import { Effect } from "effect";

import { ClientError } from "./errors";
import { currentIdentity } from "./functions";

export const MULTIBOX_SERVER_ISSUER = "https://multibox.invalid";
export const MULTIBOX_SERVER_AUDIENCE = "multibox-server";
export const MULTIBOX_SERVER_SUBJECT = "multibox:server";

export const requireServer = Effect.gen(function* () {
  const identity = yield* currentIdentity;
  if (identity?.issuer !== MULTIBOX_SERVER_ISSUER || identity.subject !== MULTIBOX_SERVER_SUBJECT) {
    return yield* new ClientError({ code: "UNAUTHORIZED" });
  }
});

export const serverActingUser = Effect.gen(function* () {
  const identity = yield* currentIdentity;
  if (identity?.issuer !== MULTIBOX_SERVER_ISSUER || identity.subject === MULTIBOX_SERVER_SUBJECT) {
    return yield* new ClientError({ code: "UNAUTHORIZED" });
  }
  return identity.subject;
});
