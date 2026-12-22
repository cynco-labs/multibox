import { MULTIBOX_SERVER_AUDIENCE, MULTIBOX_SERVER_ISSUER } from "@kael/backend/convex/lib/serverIdentity";
import { Effect, Option, Redacted } from "effect";
import { importPKCS8, SignJWT } from "jose";

import { optionalEnv, WorkOSError } from "#/lib/workos-client";

const SERVER_TOKEN_TTL_SECONDS = 5 * 60;

export const signingKey = Effect.gen(function* () {
  const pem = yield* optionalEnv("MULTIBOX_SERVER_JWT_PRIVATE_KEY").pipe(Effect.orElseSucceed(Option.none<string>));
  if (Option.isNone(pem)) {
    return yield* new WorkOSError({ message: "Set MULTIBOX_SERVER_JWT_PRIVATE_KEY to run threads without a browser session." });
  }
  return yield* Effect.tryPromise({
    try: () => importPKCS8(pem.value.replaceAll("\\n", "\n"), "ES256", { extractable: true }),
    catch: (cause) => new WorkOSError({ message: "MULTIBOX_SERVER_JWT_PRIVATE_KEY is not a PKCS#8 ES256 key.", cause }),
  });
});

export const signServerToken = Effect.fn("signServerToken")(function* (subject: string, organizationId?: string) {
  const key = yield* signingKey;
  const token = yield* Effect.tryPromise({
    try: () => new SignJWT(organizationId ? { org_id: organizationId } : {})
      .setProtectedHeader({ alg: "ES256", kid: MULTIBOX_SERVER_AUDIENCE })
      .setIssuer(MULTIBOX_SERVER_ISSUER)
      .setAudience(MULTIBOX_SERVER_AUDIENCE)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime(`${SERVER_TOKEN_TTL_SECONDS}s`)
      .sign(key),
    catch: (cause) => WorkOSError.fromCause(cause),
  });
  return Redacted.make(token);
});
