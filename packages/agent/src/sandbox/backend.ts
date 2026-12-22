import type { Effect } from "effect";

import type { SandboxStreamSurface } from "./boat";
import type { SandboxError } from "./errors";
import type { CreateSandboxOptions, ForkSandboxOptions, PreviewSurface, SandboxHandle, SandboxStatus } from "./handle";

export interface PortAccess {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface SandboxBackend {
  readonly label: string;
  create(options: CreateSandboxOptions): Effect.Effect<SandboxHandle, SandboxError>;
  start(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  status(sandboxId: string): Effect.Effect<SandboxStatus, SandboxError>;
  inspect(sandboxId: string): Effect.Effect<SandboxHandle, SandboxError>;
  delete(sandboxId: string): Effect.Effect<void, SandboxError>;
  readFile(sandboxId: string, path: string): Effect.Effect<Uint8Array, SandboxError>;
  readonly fork?: (sandboxId: string, options?: ForkSandboxOptions) => Effect.Effect<SandboxHandle, SandboxError>;
  readonly snapshot?: (sandboxId: string, name: string) => Effect.Effect<string, SandboxError>;
  readonly deleteSnapshot?: (ref: string) => Effect.Effect<void, SandboxError>;
  readonly streamUrl?: (sandboxId: string, surface: SandboxStreamSurface) => Effect.Effect<string, SandboxError>;
  readonly hostPort?: (sandboxId: string, port: number) => Effect.Effect<string, SandboxError>;
  readonly portAccess?: (sandboxId: string, port: number) => Effect.Effect<PortAccess, SandboxError>;
  readonly relays?: ReadonlyArray<PreviewSurface>;
}
