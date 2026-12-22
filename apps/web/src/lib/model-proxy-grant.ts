import { MULTIBOX_SERVER_ISSUER } from "@kael/backend/convex/lib/serverIdentity";
import { AGENT_PROVIDERS } from "@kael/backend/convex/lib/projectSettings";
import { Effect, Option, Schema } from "effect";
import { exportJWK, importJWK, jwtVerify, SignJWT } from "jose";

import { signingKey } from "#/lib/server-token";
import { optionalEnv, WorkOSError } from "#/lib/workos-client";

export const MODEL_PROXY_PATH = "/api/model-proxy";

const AUDIENCE = "kael-model-proxy";
const GRANT_TTL = "8h";

const ModelGrant = Schema.Struct({
  sub: Schema.NonEmptyString,
  org_id: Schema.optionalKey(Schema.String),
  provider: Schema.Literals(AGENT_PROVIDERS),
  thread: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  chatgpt: Schema.optionalKey(Schema.String),
});
export type ModelGrant = typeof ModelGrant.Type;

const decodeGrant = Schema.decodeUnknownEffect(ModelGrant);

export const signModelGrant = Effect.fn("signModelGrant")(function* ({ sub, ...claims }: ModelGrant) {
  const key = yield* signingKey;
  return yield* Effect.tryPromise({
    try: () => new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256" })
      .setIssuer(MULTIBOX_SERVER_ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime(GRANT_TTL)
      .sign(key),
    catch: (cause) => WorkOSError.fromCause(cause),
  });
});

export const verifyModelGrant = Effect.fn("verifyModelGrant")(function* (token: string) {
  const key = yield* signingKey;
  const payload = yield* Effect.tryPromise({
    try: async () => {
      const { kty, crv, x, y } = await exportJWK(key);
      const publicKey = await importJWK({ kty, crv, x, y }, "ES256");
      return (await jwtVerify(token, publicKey, { issuer: MULTIBOX_SERVER_ISSUER, audience: AUDIENCE, algorithms: ["ES256"] })).payload;
    },
    catch: (cause) => WorkOSError.fromCause(cause),
  });
  return yield* decodeGrant(payload);
});

const PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/;

export const modelProxyUrl = Effect.gen(function* () {
  const callback = yield* optionalEnv("WORKOS_REDIRECT_URI").pipe(Effect.orElseSucceed(Option.none<string>));
  return Option.getOrUndefined(Option.flatMap(callback, (value) => {
    if (!URL.canParse(value)) return Option.none();
    const { protocol, hostname, origin } = new URL(value);
    return protocol === "https:" && !PRIVATE_HOST.test(hostname) ? Option.some(`${origin}${MODEL_PROXY_PATH}`) : Option.none();
  }));
});
