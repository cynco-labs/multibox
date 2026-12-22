import { v, type Infer } from "convex/values";

export const inputQuestionValidator = v.object({
  question: v.string(),
  options: v.array(v.object({ label: v.string(), description: v.optional(v.string()) })),
});

export const inputRequestValidator = v.object({
  requestId: v.string(),
  assistantMessageId: v.string(),
  questions: v.array(inputQuestionValidator),
  askedAt: v.number(),
});

export type InputRequest = Infer<typeof inputRequestValidator>;
