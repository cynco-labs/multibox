import "@tanstack/react-start/server-only";

import { deriveAccountId, exchangeDeviceAuthorization, pollDeviceCode, requestDeviceCode } from "@opencoredev/loginwithchatgpt-core";
import { Clock, Duration, Effect, Option, Schedule, Schema } from "effect";

import { ApiError } from "#/lib/api-route-server";
import { chatGPTSession, codexConfig, deviceLoginEnabled, discover, revokeChatGPT, transactionKey, verifyChatGPTIdentity } from "#/lib/chatgpt-server";
import type { DeviceChallenge, DevicePoll, PlanWindow } from "#/lib/chatgpt-usage";
import { ChatGPTSession, readHarnessKeys, updateChatGPT } from "#/lib/harness-keys-server";
import { WorkOSClient } from "#/lib/workos-client";
import type { WorkOSAuth } from "#/lib/workos-session";
import { vaultStore } from "#/lib/workos-vault-store";

const CONFIRM_FOR = Duration.minutes(10);
const CONFIRM_TRIES = 5;

const cooldown = vaultStore("chatgpt-device-start", Schema.Boolean);
const challenges = vaultStore("chatgpt-device", Schema.Struct({
  id: Schema.String,
  deviceAuthId: Schema.String,
  userCode: Schema.String,
  interval: Schema.Number,
  nextPollAt: Schema.Number,
  expiresAt: Schema.Number,
  previous: Schema.optionalKey(Schema.String),
  committing: Schema.optionalKey(Schema.Boolean),
  confirming: Schema.optionalKey(Schema.Struct({
    email: Schema.String,
    code: Schema.String,
    triesLeft: Schema.Number,
    session: ChatGPTSession,
  })),
}));

const dropChallenge = Effect.fnUntraced(function* (auth: WorkOSAuth, id?: string) {
  const dropped = Option.getOrUndefined(yield* challenges.take(transactionKey(auth), (entry) => !entry.committing && (!id || entry.id === id)));
  const waiting = dropped?.confirming?.session;
  if (waiting) yield* revokeChatGPT(waiting.clientId, waiting.refreshToken);
  return dropped !== undefined;
});

export const forgetChatGPTDevice = (auth: WorkOSAuth) =>
  Effect.all([cooldown.remove(auth.user.id), dropChallenge(auth), challenges.remove(transactionKey(auth))], { discard: true });

export const DeviceAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("start") }),
  Schema.Struct({ action: Schema.Literals(["poll", "cancel"]), id: Schema.NonEmptyString }),
  Schema.Struct({ action: Schema.Literal("confirm"), id: Schema.NonEmptyString, code: Schema.NonEmptyString }),
]);

class PollPending extends Schema.TaggedError<PollPending>()("PollPending", {}) {}

const committing = () => new ApiError({ status: 409, code: "SIGN_IN_PENDING", message: "ChatGPT sign-in is finishing. Check your connection in Settings." });
const expired = () => new ApiError({ status: 410, code: "CODE_EXPIRED", message: "This sign-in expired. Request a new code." });

const maskEmail = (email: string) => `${email.slice(0, 1)}•••${email.slice(email.lastIndexOf("@"))}`;

const emailCode = (email: string) => WorkOSClient.use((client) => client.use((workos) => workos.userManagement.createMagicAuth({ email }))).pipe(
  Effect.map(({ code }) => code),
  Effect.mapError((cause) => new ApiError({
    status: 502,
    code: "EMAIL_NOT_SENT",
    message: "Could not email a confirmation code to that ChatGPT account. Try again.",
    cause,
  })),
);

const connect = Effect.fnUntraced(function* (auth: WorkOSAuth, attempt: { id: string; previous?: string | undefined }, session: ChatGPTSession) {
  yield* updateChatGPT(auth.user.id, (current) => {
    if (current?.id !== attempt.previous) return Effect.fail(expired());
    if (current && (current.subject !== session.subject || current.codexAccountId !== session.codexAccountId)) {
      return Effect.fail(new ApiError({ status: 409, code: "ACCOUNT_CHANGED", message: "Disconnect ChatGPT before linking another account." }));
    }
    return Effect.succeed(session);
  }).pipe(Effect.ensuring(challenges.removeIf(transactionKey(auth), (entry) => entry.id === attempt.id).pipe(Effect.ignore)));
  return { connected: true } satisfies DevicePoll;
});

const confirmEmail = Effect.fnUntraced(function* (auth: WorkOSAuth, id: string, code: string) {
  const checked = yield* challenges.update(transactionKey(auth), (current) => Effect.gen(function* () {
    const entry = Option.getOrUndefined(current);
    const now = yield* Clock.currentTimeMillis;
    if (entry?.id !== id || !entry.confirming || now >= entry.expiresAt) return yield* expired();
    if (entry.committing) return yield* committing();
    if (entry.confirming.triesLeft <= 0) return yield* expired();
    if (entry.confirming.code === code.replace(/\s/g, "")) return { value: { ...entry, committing: true }, ttl: "1 minute" };
    const confirming = { ...entry.confirming, triesLeft: entry.confirming.triesLeft - 1 };
    return { value: { ...entry, confirming }, ttl: Duration.millis(entry.expiresAt - now) };
  }));
  if (!checked.confirming) return yield* expired();
  const { session, triesLeft } = checked.confirming;
  if (checked.committing) {
    return yield* connect(auth, checked, session).pipe(Effect.tapError(() => revokeChatGPT(session.clientId, session.refreshToken)));
  }
  if (triesLeft > 0) {
    return yield* new ApiError({ status: 400, code: "WRONG_CODE", message: `That code is not right. You have ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left.` });
  }
  yield* dropChallenge(auth, id);
  return yield* new ApiError({ status: 410, code: "CODE_EXPIRED", message: "Too many wrong codes. Request a new sign-in code." });
});

export const deviceSignIn = Effect.fn("deviceSignIn")(function* (auth: WorkOSAuth, input: typeof DeviceAction.Type) {
  if (!auth.sessionId || !deviceLoginEnabled()) return yield* expired();
  const key = transactionKey(auth);
  const config = codexConfig();
  if (input.action === "start") {
    yield* cooldown.update(auth.user.id, (current) => Option.isSome(current)
      ? Effect.fail(new ApiError({ status: 429, code: "TRY_LATER", message: "Wait a few seconds before requesting a new code." }))
      : Effect.succeed({ value: true, ttl: "10 seconds" }));
    yield* dropChallenge(auth);
    const previous = (yield* readHarnessKeys(auth.user.id)).chatgpt?.id;
    const now = yield* Clock.currentTimeMillis;
    const { deviceAuthId, userCode, verificationUrl, interval, expiresAt } = yield* Effect.tryPromise({
      try: () => requestDeviceCode(config, () => now),
      catch: (cause) => new ApiError({ status: 502, code: "DEVICE_UNAVAILABLE", message: "Could not get a sign-in code from OpenAI. Try again.", cause }),
    });
    const id = crypto.randomUUID();
    yield* challenges.update(key, (current) => Option.getOrUndefined(current)?.committing
      ? Effect.fail(committing())
      : Effect.succeed({
          value: { id, deviceAuthId, userCode, interval, expiresAt, nextPollAt: now + interval * 1000, ...(previous ? { previous } : {}) },
          ttl: Duration.millis(expiresAt - now),
        }));
    return { id, userCode, verificationUrl, interval } satisfies DeviceChallenge;
  }
  if (input.action === "cancel") {
    if (yield* dropChallenge(auth, input.id)) return { connected: false } satisfies DevicePoll;
    yield* challenges.get(key).pipe(
      Effect.flatMap((current) => Option.getOrUndefined(current)?.id === input.id ? Effect.fail(committing()) : Effect.void),
      Effect.retry({ while: (error) => error instanceof ApiError, schedule: Schedule.spaced("250 millis"), times: 20 }),
    );
    return { connected: Boolean((yield* readHarnessKeys(auth.user.id)).chatgpt) } satisfies DevicePoll;
  }
  if (input.action === "confirm") return yield* confirmEmail(auth, input.id, input.code);
  const attempt = yield* challenges.update(key, (current) => Effect.gen(function* () {
    const entry = Option.getOrUndefined(current);
    const now = yield* Clock.currentTimeMillis;
    if (entry?.id !== input.id || now >= entry.expiresAt) return yield* expired();
    if (entry.confirming) return { value: entry, ttl: Duration.millis(entry.expiresAt - now) };
    if (entry.committing || now < entry.nextPollAt) return yield* new PollPending();
    return { value: { ...entry, nextPollAt: now + entry.interval * 1000 }, ttl: Duration.millis(entry.expiresAt - now) };
  })).pipe(Effect.catchTag("PollPending", () => Effect.succeed(undefined)));
  if (!attempt) return { connected: false } satisfies DevicePoll;
  if (attempt.confirming) return { connected: false, confirm: maskEmail(attempt.confirming.email) } satisfies DevicePoll;
  const poll = yield* Effect.tryPromise({
    try: () => pollDeviceCode(config, attempt),
    catch: (cause) => new ApiError({ status: 502, code: "POLL_FAILED", message: "Could not verify approval with OpenAI. Request a new code.", cause }),
  });
  if (poll.status === "pending") return { connected: false } satisfies DevicePoll;
  const tokens = yield* Effect.tryPromise({ try: () => exchangeDeviceAuthorization(config, poll), catch: expired });
  const { refreshToken } = tokens;
  if (!refreshToken) return yield* expired();
  return yield* Effect.gen(function* () {
    if (!tokens.idToken || !tokens.expiresAt) return yield* expired();
    const { jwks_uri } = yield* discover;
    const { subject, verifiedEmail } = yield* verifyChatGPTIdentity(tokens.idToken, jwks_uri, config.clientId);
    if (!verifiedEmail) {
      return yield* new ApiError({
        status: 403,
        code: "EMAIL_UNVERIFIED",
        message: "ChatGPT has not verified that account's email address. Verify it in ChatGPT, then request a new code.",
      });
    }
    const codexAccountId = deriveAccountId(tokens.idToken);
    if (!codexAccountId) return yield* expired();
    const session = {
      id: crypto.randomUUID(), subject, clientId: config.clientId, codexAccountId,
      accessToken: tokens.accessToken, refreshToken, expiresAt: tokens.expiresAt,
    };
    const own = auth.user.emailVerified && verifiedEmail.toLowerCase() === auth.user.email.toLowerCase();
    const confirming = own ? undefined : { email: verifiedEmail, code: yield* emailCode(verifiedEmail), triesLeft: CONFIRM_TRIES, session };
    const confirmBy = (yield* Clock.currentTimeMillis) + Duration.toMillis(CONFIRM_FOR);
    yield* challenges.update(key, (current) => {
      const entry = Option.getOrUndefined(current);
      if (entry?.id !== attempt.id || entry.committing || entry.confirming) return Effect.fail(expired());
      return Effect.succeed(confirming
        ? { value: { ...entry, confirming, expiresAt: confirmBy }, ttl: CONFIRM_FOR }
        : { value: { ...entry, committing: true }, ttl: "1 minute" });
    });
    if (confirming) return { connected: false, confirm: maskEmail(verifiedEmail) } satisfies DevicePoll;
    return yield* connect(auth, attempt, session);
  }).pipe(Effect.tapError(() => revokeChatGPT(config.clientId, refreshToken)));
});

const Window = Schema.optionalKey(Schema.NullOr(Schema.Struct({
  used_percent: Schema.Finite,
  limit_window_seconds: Schema.Finite,
  reset_at: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
})));
const Usage = Schema.Struct({
  rate_limit: Schema.Struct({ primary_window: Window, secondary_window: Window }),
});

export const codexUsage = Effect.fn("codexUsage")(function* (userId: string) {
  const current = (yield* readHarnessKeys(userId)).chatgpt;
  const accountId = current?.codexAccountId;
  if (!accountId) return [];
  const { accessToken } = yield* chatGPTSession(userId, current.id, "usage");
  const response = yield* Effect.tryPromise(async () => {
    const result = await fetch("https://chatgpt.com/backend-api/wham/usage", {
      headers: { Authorization: `Bearer ${accessToken}`, "ChatGPT-Account-Id": accountId },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!result.ok) throw new Error();
    return Schema.decodeUnknownSync(Usage)(await result.json());
  });
  const { primary_window, secondary_window } = response.rate_limit;
  const windows: PlanWindow[] = [];
  for (const [label, seconds] of [["5h", 18000], ["7d", 604800]] as const) {
    const window = [primary_window, secondary_window].find((entry) => entry?.limit_window_seconds === seconds);
    if (window) windows.push({
      label, remaining: Math.max(0, Math.min(100, 100 - window.used_percent)),
      resetAt: window.reset_at ? window.reset_at * 1000 : null,
    });
  }
  return windows;
});
