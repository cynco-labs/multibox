import { MAX_INPUT_OPTIONS, MAX_INPUT_QUESTIONS, MIN_INPUT_OPTIONS } from "@kael/shared/input-request";
import { Effect, Schema } from "effect";

import { TrimmedText } from "./internal/schema";
import { agentTool, type AgentTool } from "./tool";

export class AskUserError extends Schema.TaggedError<AskUserError>()("AskUserError", {
  message: Schema.String,
}) {}

const Option = Schema.Struct({
  label: TrimmedText(1, 80, "The answer in a few words."),
  description: Schema.optional(TrimmedText(1, 240, "What choosing it means, in one short sentence.")),
});

const Question = Schema.Struct({
  question: TrimmedText(1, 600, "One question, with the context needed to answer it."),
  options: Schema.Array(Option).check(Schema.isBetweenLength(MIN_INPUT_OPTIONS, MAX_INPUT_OPTIONS)).annotate({
    description: `${MIN_INPUT_OPTIONS} to ${MAX_INPUT_OPTIONS} answers to pick from, the one you recommend first. The user can always type their own answer instead, so do not add an option for that.`,
  }),
});

const AskUserInput = Schema.Struct({
  questions: Schema.Array(Question).check(Schema.isBetweenLength(1, MAX_INPUT_QUESTIONS)).annotate({
    description: `The questions, at most ${MAX_INPUT_QUESTIONS}. Ask everything you need at once.`,
  }),
});

export type AskUserInput = typeof AskUserInput.Type;

export const ASK_USER_TOOL = "ask_user";

export const askUserTool = <R>(ask: (input: AskUserInput) => Effect.Effect<string, unknown, R>): AgentTool<R> => agentTool(
  ASK_USER_TOOL,
  "Ask the user for a decision that only they can make. The questions show above their message box with your options. Asking ends your turn at once; the answer arrives as the user's next message and starts a new turn.",
  AskUserInput,
  ask,
);
