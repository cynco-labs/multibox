import type { SandboxBackendName } from "@multibox/shared/sandbox-backends";
import type { Capability, Sandbox as SdkSandbox } from "@opencoredev/sandbox-sdk";
import type { Effect } from "effect";

import type { SandboxError } from "./errors";

export interface CreateSandboxOptions {
  backend: SandboxBackendName;
  name?: string;
  labels?: Record<string, string>;
  snapshot?: string;
}

export interface ForkSandboxOptions {
  labels?: Record<string, string>;
  since?: number;
}

export interface SandboxSessionOptions {
  sandboxId: string;
  workDir: string;
}

export type SandboxRuntimeStatus = "started" | "stopped" | "unknown";

export interface SandboxStatus {
  readonly status: SandboxRuntimeStatus;
  readonly rawState?: string;
}

export type SandboxFeature = "fork" | "snapshot";

export type PreviewSurface = "desktop" | "browser" | "terminal";

export type PreviewRoute = "hosted" | "relayed";

export type SdkSandboxHandle = SdkSandbox<unknown, Capability>;

export interface SandboxHandle {
  readonly id: string;
  readonly name: string | undefined;
  readonly labels: Readonly<Record<string, string>>;
  readonly keepAlive: Effect.Effect<void, SandboxError>;
  readonly sdk: SdkSandboxHandle;
}

export interface SandboxSession {
  readonly sandbox: SandboxHandle;
  readonly sdk: SdkSandboxHandle;
  readonly workDir: string;
}

export const sandboxSession = (sandbox: SandboxHandle, workDir: string): SandboxSession =>
  ({ sandbox, sdk: sandbox.sdk, workDir });
