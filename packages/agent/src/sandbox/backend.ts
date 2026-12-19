import type { Effect } from "effect";

import type { SandboxStreamSurface } from "./boat";
import type { SandboxError } from "./errors";
import type { CreateSandboxOptions, ForkSandboxOptions, SandboxHandle, SandboxStatus } from "./handle";

export interface SandboxBackend {
  create(options: Omit<CreateSandboxOptions, "sandboxId">): Effect.Effect<SandboxHandle, SandboxError>;
  fork(sandboxId: string, options?: ForkSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  snapshot(sandboxId: string, name: string): Effect.Effect<string, SandboxError>;
  deleteSnapshot(ref: string): Effect.Effect<void, SandboxError>;
  start(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  status(sandboxId: string): Effect.Effect<SandboxStatus, SandboxError>;
  inspect(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  delete(sandboxId: string): Effect.Effect<void, SandboxError>;
  streamUrl(sandboxId: string, surface: SandboxStreamSurface): Effect.Effect<string, SandboxError>;
  hostPort(sandboxId: string, port: number): Effect.Effect<string, SandboxError>;
  readFile(sandboxId: string, path: string): Effect.Effect<Uint8Array, SandboxError>;
}
