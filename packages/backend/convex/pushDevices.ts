import { THREAD_ALERT_TEXT } from "@kael/shared/thread-alert";
import { v } from "convex/values";
import { Clock, Effect, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, mutation } from "./_generated/server";
import { runMutation } from "./lib/action";
import { threadAlertKindValidator } from "./lib/alerts";
import { ClientError } from "./lib/errors";
import { currentUserId, dbRead, dbWrite, runMutationHandler } from "./lib/functions";
import { runDefaultAction } from "./lib/runtime";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_TOKEN = /^Expo(?:nent)?PushToken\[[\w-]+\]$/;
const MAX_DEVICES = 10;

const ExpoTickets = Schema.Struct({
  data: Schema.Array(Schema.Struct({
    status: Schema.String,
    details: Schema.optional(Schema.Struct({ error: Schema.optional(Schema.String) })),
  })),
});

const deviceByToken = (token: string) =>
  dbRead((db) => db.query("pushDevices").withIndex("by_token", (q) => q.eq("token", token)).unique());

export const register = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    if (!EXPO_TOKEN.test(args.token)) return yield* new ClientError({ code: "INVALID_PUSH_TOKEN" });
    const updatedAt = yield* Clock.currentTimeMillis;
    const device = yield* deviceByToken(args.token);
    if (device) {
      yield* dbWrite((db) => db.patch(device._id, { authorId, updatedAt }));
      return null;
    }
    const devices = yield* dbRead((db) => db.query("pushDevices").withIndex("by_author", (q) => q.eq("authorId", authorId)).collect());
    const stale = devices.sort((left, right) => right.updatedAt - left.updatedAt).slice(MAX_DEVICES - 1);
    yield* Effect.forEach(stale, (row) => dbWrite((db) => db.delete(row._id)), { discard: true });
    yield* dbWrite((db) => db.insert("pushDevices", { authorId, token: args.token, updatedAt }));
    return null;
  })),
});

export const unregister = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    const authorId = yield* currentUserId;
    const device = yield* deviceByToken(args.token);
    if (device?.authorId === authorId) yield* dbWrite((db) => db.delete(device._id));
    return null;
  })),
});

export const forgetInternal = internalMutation({
  args: { tokens: v.array(v.string()) },
  returns: v.null(),
  handler: (ctx, args) => runMutationHandler(ctx, Effect.gen(function* () {
    for (const token of args.tokens) {
      const device = yield* deviceByToken(token);
      if (device) yield* dbWrite((db) => db.delete(device._id));
    }
    return null;
  })),
});

export const sendAlertInternal = internalAction({
  args: {
    tokens: v.array(v.string()),
    kind: threadAlertKindValidator,
    title: v.string(),
    projectId: v.string(),
    threadId: v.string(),
  },
  returns: v.null(),
  handler: (ctx, args): Promise<null> => runDefaultAction(ctx, Effect.gen(function* () {
    const response = yield* HttpClient.execute(HttpClientRequest.post(EXPO_PUSH_URL).pipe(
      HttpClientRequest.bodyJsonUnsafe(args.tokens.map((to) => ({
        to,
        title: args.title,
        body: THREAD_ALERT_TEXT[args.kind],
        sound: "default",
        data: { projectId: args.projectId, threadId: args.threadId, title: args.title },
      }))),
    )).pipe(Effect.timeout("15 seconds"));
    const tickets = Schema.decodeUnknownOption(ExpoTickets)(yield* response.json);
    if (response.status !== 200 || Option.isNone(tickets)) {
      yield* Effect.logWarning(`Expo did not accept a push notification (${response.status})`);
      return null;
    }
    const gone = args.tokens.filter((_, index) => tickets.value.data[index]?.details?.error === "DeviceNotRegistered");
    if (gone.length > 0) yield* runMutation(internal.pushDevices.forgetInternal, { tokens: gone });
    return null;
  })),
});
