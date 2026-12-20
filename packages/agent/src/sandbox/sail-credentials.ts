import { Context, Effect, Option } from "effect";

import type { SandboxError } from "./errors";

export type SailKeySource = Effect.Effect<Option.Option<string>, SandboxError>;

export const SailCredentials = Context.Reference<Option.Option<SailKeySource>>(
  "@multibox/agent/sandbox/SailCredentials",
  { defaultValue: Option.none },
);

export const withSailCredentials = (source: SailKeySource) =>
  Effect.provideService(SailCredentials, Option.some(source));
