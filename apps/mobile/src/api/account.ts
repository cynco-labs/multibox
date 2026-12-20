import { ACCOUNT_API } from "@multibox/shared/web-api";
import { Duration, Effect, Schema } from "effect";

import { Session } from "../auth/Session";
import { decodeJson, jsonRequest, withTimeout } from "./http";
import { WebApi } from "./WebApi";

const ACCOUNT_DELETION_TIMEOUT = Duration.minutes(3);

const Deleted = Schema.Struct({ deleted: Schema.Literal(true) });

export const deleteAccount = Effect.fn("deleteAccount")(function* (confirmation: string) {
  const api = yield* WebApi;
  yield* api.execute(jsonRequest("DELETE", ACCOUNT_API, { confirmation })).pipe(
    Effect.flatMap(decodeJson(Deleted)),
    withTimeout(ACCOUNT_DELETION_TIMEOUT),
  );
  yield* Session.use((session) => session.forget);
});
