import { createPrivateKey } from "node:crypto";
import type { ProjectRecord } from "@multibox/backend/convex/lib/projectListRow";
import { Cache, Clock, Context, DateTime, Duration, Effect, Exit, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { SignJWT } from "jose";

import { redactGitDiagnostic } from "#/lib/git-diagnostics";
import {
  GithubApi,
  GithubConnectionError,
  githubRequest,
  GithubRequestError,
} from "#/lib/github-api";
import {
  buildGithubAppInstallUrl,
  decodeGithubAppPrivateKey,
  getTrustedGithubInstallationUrl,
} from "#/lib/github-app-config";
import { GithubAppUserOAuth, githubAppUserStatus, githubAppUserToken } from "#/lib/github-app-user-server";
import { optionalEnv, WorkOSClient, type WorkOSError } from "#/lib/workos-client";
import { WorkOSSession } from "#/lib/workos-session";

const INSTALLATION_TOKEN_REUSE_MARGIN = Duration.minutes(5);

const InstallationBody = Schema.Struct({
  id: Schema.optionalKey(Schema.Number),
  html_url: Schema.optionalKey(Schema.String),
  permissions: Schema.optionalKey(Schema.Struct({ contents: Schema.optionalKey(Schema.String) })),
});
const AppBody = Schema.Struct({ slug: Schema.optionalKey(Schema.String) });
const AccessTokenBody = Schema.Struct({
  token: Schema.optionalKey(Schema.String),
  expires_at: Schema.optionalKey(Schema.String),
  repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ full_name: Schema.optionalKey(Schema.String) }))),
});
const MessageBody = Schema.Struct({ message: Schema.optionalKey(Schema.String) });

export type GithubInstallationStatus =
  | { installed: true; installUrl: string; action: "installed" }
  | { installed: false; installUrl: string; action: "install" | "configure" };

const invalidRepository = () => new GithubConnectionError({ message: "Invalid GitHub repository." });

const repositoryCoordinates = (owner: string, repo: string) => {
  const normalizedOwner = owner.trim();
  const normalizedRepo = repo.trim();
  return !normalizedOwner || !normalizedRepo || /[\\/]/.test(normalizedOwner) || /[\\/]/.test(normalizedRepo)
    ? Effect.fail(invalidRepository())
    : Effect.succeed({ owner: normalizedOwner, repo: normalizedRepo });
};

const repoUrl = (owner: string, repo: string) =>
  `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

const TOKEN_PERMISSIONS = {
  contents_write: { contents: "write" },
  contents_read: { contents: "read" },
  pull_requests: { pull_requests: "read" },
  pull_request_reviews: { pull_requests: "write" },
};

type TokenScope = keyof typeof TOKEN_PERMISSIONS;

export class GithubApp extends Context.Service<GithubApp, {
  readonly installUrl: Effect.Effect<string, GithubConnectionError | GithubRequestError>;
  installationStatus(owner: string, repo: string): Effect.Effect<GithubInstallationStatus, GithubConnectionError | GithubRequestError>;
  repositoryReadToken(owner: string, repo: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError>;
  repositoryWriteToken(owner: string, repo: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError>;
  repositoryWriteTokenForFullName(fullName: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError>;
  pullRequestReadToken(fullName: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError>;
  pullRequestReviewToken(fullName: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError>;
}>()("@multibox/web/lib/github-oauth-server/GithubApp") {
  static readonly layer = Layer.effect(GithubApp, Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const appId = Option.map(yield* optionalEnv("GITHUB_APP_ID"), (value) => value.trim());
    const encodedKey = Option.map(yield* optionalEnv("GITHUB_APP_PRIVATE_KEY"), (value) => Redacted.make(value.trim()));

    const appJwt = Effect.gen(function* () {
      if (Option.isNone(appId) || Option.isNone(encodedKey)) {
        return yield* new GithubConnectionError({
          message: "GitHub App sandbox access is not configured. Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.",
        });
      }
      const key = yield* Effect.try({
        try: () => createPrivateKey(decodeGithubAppPrivateKey(Redacted.value(encodedKey.value))),
        catch: () => new GithubConnectionError({
          message: "GITHUB_APP_PRIVATE_KEY must contain the complete PEM private key downloaded from the Multibox GitHub App.",
        }),
      });
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      return yield* Effect.promise(() => new SignJWT({})
        .setProtectedHeader({ alg: "RS256" })
        .setIssuedAt(now - 60)
        .setIssuer(appId.value)
        .setExpirationTime(now + 9 * 60)
        .sign(key));
    });

    const send = (request: HttpClientRequest.HttpClientRequest) =>
      Effect.flatMap(appJwt, (jwt) => client.execute(githubRequest(jwt)(request))).pipe(
        Effect.catchTag("HttpClientError", (cause) => Effect.fail(new GithubRequestError({ message: cause.message, cause }))),
      );

    const body = <S extends Schema.Decoder<unknown>>(schema: S) => (response: HttpClientResponse.HttpClientResponse) =>
      HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError((cause) => new GithubRequestError({ message: "GitHub returned an unexpected response.", cause })),
      );

    const rejected = (response: HttpClientResponse.HttpClientResponse, fallback: string) =>
      HttpClientResponse.schemaBodyJson(MessageBody)(response).pipe(
        Effect.option,
        Effect.flatMap((message) => Effect.fail(new GithubConnectionError({
          message: Option.flatMap(message, ({ message }) => Option.fromUndefinedOr(message)).pipe(Option.getOrElse(() => fallback)),
        }))),
      );

    const appJson = Effect.fnUntraced(function* <S extends Schema.Decoder<unknown>>(
      request: HttpClientRequest.HttpClientRequest,
      schema: S,
    ) {
      const response = yield* send(request);
      if (response.status === 404) {
        return yield* new GithubConnectionError({
          message: "Install the Multibox GitHub App on this repository before opening it in a sandbox.",
        });
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* rejected(response, "Could not authorize the project repository for sandbox Git access.");
      }
      const decoded: S["Type"] = yield* body(schema)(response);
      return decoded;
    });

    const installUrlCache = yield* Cache.makeWith(() => Effect.gen(function* () {
      const { slug } = yield* appJson(HttpClientRequest.get("https://api.github.com/app"), AppBody);
      if (!slug) return yield* new GithubConnectionError({ message: "GitHub did not return a valid Multibox App slug." });
      return yield* Effect.try({
        try: () => buildGithubAppInstallUrl(slug),
        catch: () => new GithubConnectionError({ message: "GitHub did not return a valid Multibox App slug." }),
      });
    }), {
      capacity: 1,
      timeToLive: Exit.match({ onFailure: () => Duration.zero, onSuccess: () => Duration.infinity }),
    });
    const installUrl = Cache.get(installUrlCache, undefined).pipe(Effect.withSpan("GithubApp.installUrl"));

    const ownerInstallationUrl = Effect.fnUntraced(function* (owner: string) {
      const encodedOwner = encodeURIComponent(owner);
      for (const endpoint of [
        `https://api.github.com/orgs/${encodedOwner}/installation`,
        `https://api.github.com/users/${encodedOwner}/installation`,
      ]) {
        const response = yield* send(HttpClientRequest.get(endpoint));
        if (response.status === 404) continue;
        if (response.status < 200 || response.status >= 300) {
          return yield* rejected(response, "Could not check the Multibox GitHub App installation for this account.");
        }
        const installation = yield* body(InstallationBody)(response);
        return getTrustedGithubInstallationUrl(installation.html_url);
      }
      return undefined;
    });

    const installationStatus = Effect.fn("GithubApp.installationStatus")(function* (
      owner: string,
      repo: string,
    ): Effect.fn.Return<GithubInstallationStatus, GithubConnectionError | GithubRequestError> {
      const coordinates = yield* repositoryCoordinates(owner, repo);
      const response = yield* send(HttpClientRequest.get(`${repoUrl(coordinates.owner, coordinates.repo)}/installation`));

      if (response.status === 404) {
        const [newInstallUrl, existingInstallationUrl] = yield* Effect.all(
          [installUrl, ownerInstallationUrl(coordinates.owner)],
          { concurrency: "unbounded" },
        );
        return existingInstallationUrl
          ? { installed: false, installUrl: existingInstallationUrl, action: "configure" }
          : { installed: false, installUrl: newInstallUrl, action: "install" };
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* rejected(response, "Could not check whether the Multibox GitHub App can access this repository.");
      }

      const installation = yield* body(InstallationBody)(response);
      if (installation.permissions?.contents !== "write") {
        const trusted = getTrustedGithubInstallationUrl(installation.html_url);
        return { installed: false, installUrl: trusted ?? (yield* installUrl), action: "configure" };
      }
      return { installed: true, installUrl: yield* installUrl, action: "installed" };
    });

    const mintRepositoryToken = Effect.fnUntraced(function* (cacheKey: string) {
      const [scope, fullName = ""] = cacheKey.split(" ");
      const [owner = "", repo = ""] = fullName.split("/");
      const installation = yield* appJson(HttpClientRequest.get(`${repoUrl(owner, repo)}/installation`), InstallationBody);
      const access = yield* appJson(
        HttpClientRequest.post(`https://api.github.com/app/installations/${installation.id}/access_tokens`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            repositories: [repo],
            permissions: TOKEN_PERMISSIONS[scope as TokenScope] ?? TOKEN_PERMISSIONS.contents_read,
          }),
        ),
        AccessTokenBody,
      );
      if (!access.token) return yield* new GithubConnectionError({ message: "GitHub did not issue a repository access token." });
      if (access.repositories && !access.repositories.some((entry) => entry.full_name?.toLowerCase() === fullName)) {
        return yield* new GithubConnectionError({ message: "GitHub issued a token for a different repository." });
      }
      const now = yield* DateTime.now;
      const expiresAt = Option.fromUndefinedOr(access.expires_at).pipe(Option.flatMap(DateTime.make));
      const lifetime = Option.match(expiresAt, {
        onNone: () => Duration.minutes(50),
        onSome: (expiry) => Duration.millis(Math.max(0, DateTime.toEpochMillis(expiry) - DateTime.toEpochMillis(now))),
      });
      return { token: Redacted.make(access.token), reuseFor: Duration.subtract(lifetime, INSTALLATION_TOKEN_REUSE_MARGIN) };
    });

    const repositoryTokens = yield* Cache.makeWith(mintRepositoryToken, {
      capacity: 1_000,
      timeToLive: Exit.match({
        onFailure: () => Duration.zero,
        onSuccess: ({ reuseFor }) => Duration.isNegative(reuseFor) ? Duration.zero : reuseFor,
      }),
    });

    const scopedToken = Effect.fnUntraced(function* (scope: TokenScope, owner: string, repo: string) {
      const coordinates = yield* repositoryCoordinates(owner, repo);
      const { token } = yield* Cache.get(repositoryTokens, `${scope} ${`${coordinates.owner}/${coordinates.repo}`.toLowerCase()}`);
      return token;
    });

    const forFullName = (scope: TokenScope, fullName: string) => {
      const [owner, repo, ...extra] = fullName.split("/");
      return !owner || !repo || extra.length > 0 ? Effect.fail(invalidRepository()) : scopedToken(scope, owner, repo);
    };

    return GithubApp.of({
      installUrl,
      installationStatus,
      repositoryReadToken: (owner, repo) => scopedToken("contents_read", owner, repo),
      repositoryWriteToken: (owner, repo) => scopedToken("contents_write", owner, repo),
      repositoryWriteTokenForFullName: (fullName) => forFullName("contents_write", fullName),
      pullRequestReadToken: (fullName) => forFullName("pull_requests", fullName),
      pullRequestReviewToken: (fullName) => forFullName("pull_request_reviews", fullName),
    });
  }));
}

export class GithubAccount extends Context.Service<GithubAccount, {
  oauthToken(userId: string): Effect.Effect<Redacted.Redacted<string>, GithubConnectionError | GithubRequestError | WorkOSError>;
}>()("@multibox/web/lib/github-oauth-server/GithubAccount") {
  static readonly layer = Layer.effect(GithubAccount, Effect.gen(function* () {
    const workos = yield* WorkOSClient;
    const appUserOAuth = yield* GithubAppUserOAuth;
    const provide = <A, E>(effect: Effect.Effect<A, E, WorkOSClient | GithubAppUserOAuth>) => effect.pipe(
      Effect.provideService(WorkOSClient, workos),
      Effect.provideService(GithubAppUserOAuth, appUserOAuth),
    );

    const oauthToken = Effect.fn("GithubAccount.oauthToken")(function* (userId: string) {
      const grant = yield* provide(githubAppUserToken(userId));
      if (Option.isSome(grant)) return Redacted.make(grant.value.accessToken);
      const { status } = yield* provide(githubAppUserStatus(userId));
      return yield* new GithubConnectionError({
        message: status === "reconnect" ? "Reconnect GitHub in Settings to continue." : "Connect GitHub in Settings to continue.",
      });
    });

    return GithubAccount.of({ oauthToken });
  }));
}

export const currentUserGithubToken = Effect.gen(function* () {
  const auth = yield* WorkOSSession.use((session) => session.requireAuth);
  return yield* GithubAccount.use((account) => account.oauthToken(auth.user.id));
});

export class RepositoryReplacedError extends Schema.TaggedError<RepositoryReplacedError>()("RepositoryReplacedError", {
  message: Schema.String,
}) {}

const seenByUser = (userToken: Redacted.Redacted<string>, owner: string, repo: string) =>
  GithubApi.use((github) => github.repository(userToken, owner, repo)).pipe(
    Effect.map((repository) => ({ denied: false, id: Option.some(repository.id) })),
    Effect.catch((error) => Effect.succeed({
      denied: error._tag === "GithubApiError" && (error.status === 403 || error.status === 404),
      id: Option.none<number>(),
    })),
  );

export const userRepositoryReadToken = Effect.fn("userRepositoryReadToken")(function* (owner: string, repo: string, repositoryId?: number) {
  const userToken = Option.getOrUndefined(yield* Effect.option(currentUserGithubToken));
  const [seen, appToken] = yield* Effect.all([
    userToken ? seenByUser(userToken, owner, repo) : Effect.succeed({ denied: false, id: Option.none<number>() }),
    Effect.result(GithubApp.use((app) => app.repositoryReadToken(owner, repo))),
  ], { concurrency: "unbounded" });
  if (seen.denied) return yield* new GithubConnectionError({ message: `GitHub says you can no longer access ${owner}/${repo}.` });
  const token = appToken._tag === "Success" ? appToken.success : userToken ?? (yield* appToken.failure);
  if (repositoryId === undefined) return token;
  const id = Option.isSome(seen.id) ? seen.id.value : (yield* GithubApi.use((github) => github.repository(token, owner, repo))).id;
  if (id !== repositoryId) {
    return yield* new RepositoryReplacedError({
      message: `${owner}/${repo} is no longer the GitHub repository this project was created from. Create a new project from the repository you want.`,
    });
  }
  return token;
});

export const projectRepositoryReadToken = (project: Pick<ProjectRecord, "repoOwner" | "repoName" | "githubRepositoryId">) =>
  userRepositoryReadToken(project.repoOwner, project.repoName, project.githubRepositoryId).pipe(
    Effect.catchIf((error) => error._tag !== "RepositoryReplacedError", () => Effect.undefined),
  );

export function safeErrorMessage(error: unknown, fallback = "Something went wrong.") {
  return error instanceof Error ? redactGitDiagnostic(error.message) : fallback;
}
