export const SANDBOX_BACKENDS = ["boat", "sail", "boxcompute", "bruny"] as const;
export type SandboxBackendName = (typeof SANDBOX_BACKENDS)[number];

export const API_KEY_BACKENDS = ["sail", "boxcompute", "bruny"] as const;
export type ApiKeyBackend = (typeof API_KEY_BACKENDS)[number];

export const DEFAULT_SANDBOX_BACKEND: SandboxBackendName = "boat";

export const SANDBOX_BACKEND_LABELS: Record<SandboxBackendName, string> = {
  boat: "Boat",
  sail: "Sail",
  boxcompute: "BoxCompute",
  bruny: "Bruny",
};

const ID_PREFIXES: Record<ApiKeyBackend, string> = {
  sail: "sail:",
  boxcompute: "bc:",
  bruny: "bruny:",
};

export const sandboxIdPrefix = (backend: ApiKeyBackend) => ID_PREFIXES[backend];

export function sandboxBackendOf(sandboxId: string): SandboxBackendName {
  for (const backend of API_KEY_BACKENDS) {
    if (sandboxId.startsWith(ID_PREFIXES[backend])) return backend;
  }
  return "boat";
}

export const prefixSandboxId = (backend: ApiKeyBackend, native: string) =>
  native.startsWith(ID_PREFIXES[backend]) ? native : `${ID_PREFIXES[backend]}${native}`;

export const nativeSandboxId = (backend: ApiKeyBackend, id: string) =>
  id.startsWith(ID_PREFIXES[backend]) ? id.slice(ID_PREFIXES[backend].length) : id;

export const isApiKeyBackend = (backend: SandboxBackendName): backend is ApiKeyBackend => backend !== "boat";

export function threadSandboxBackend(thread: { sandboxBackend?: SandboxBackendName; sandboxId?: string }) {
  return thread.sandboxBackend ?? (thread.sandboxId ? sandboxBackendOf(thread.sandboxId) : undefined);
}
