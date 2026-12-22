import { Schema } from "effect";

export const decodeAlertedThread = Schema.decodeUnknownOption(Schema.Struct({
  projectId: Schema.String,
  threadId: Schema.String,
  title: Schema.optional(Schema.String),
}));
