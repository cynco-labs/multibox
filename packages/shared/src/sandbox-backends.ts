export const SANDBOX_BACKENDS = ["boat", "e2b", "daytona", "freestyle", "sail", "boxcompute", "bruny"] as const;
export type SandboxBackendName = (typeof SANDBOX_BACKENDS)[number];
export type ApiKeyBackend = Exclude<SandboxBackendName, "boat">;

export const DEFAULT_SANDBOX_BACKEND: SandboxBackendName = "boat";

export interface SandboxProvider {
  readonly label: string;
  readonly summary: string;
  readonly features: readonly string[];
  readonly note: string;
}

export interface ApiKeySandboxProvider extends SandboxProvider {
  readonly idPrefix: string;
  readonly keyUrl: string;
  readonly keyHint: string;
  readonly keyPrefix?: string;
  readonly paymentRequired: string;
}

export const API_KEY_PROVIDERS: Readonly<Record<ApiKeyBackend, ApiKeySandboxProvider>> = {
  e2b: {
    label: "E2B",
    idPrefix: "e2b:",
    summary: "Fast start, pauses with its memory, terminal",
    features: ["Terminal", "Pauses when idle", "Keeps memory", "Snapshots"],
    keyUrl: "https://e2b.dev/dashboard?tab=keys",
    keyHint: "In E2B, open API Keys.",
    keyPrefix: "e2b_",
    note: "Kael adds a 4 vCPU, 8 GB template named kael to your E2B project. E2B bills you directly.",
    paymentRequired: "Your E2B credit has run out. Add a payment method in E2B, then try again.",
  },
  daytona: {
    label: "Daytona",
    idPrefix: "daytona:",
    summary: "Persistent disk, terminal and snapshots",
    features: ["Terminal", "Persistent disk", "Stops when idle", "Snapshots"],
    keyUrl: "https://app.daytona.io/dashboard/keys",
    keyHint: "Give it sandbox and snapshot write and delete access.",
    note: "Machines have 2 vCPU and 4 GB. Processes end when a machine stops. Daytona bills you directly.",
    paymentRequired: "Your Daytona credit has run out. Add credit in Daytona, then try again.",
  },
  freestyle: {
    label: "Freestyle",
    idPrefix: "freestyle:",
    summary: "Full VM with Docker, pauses with its memory",
    features: ["Docker", "Pauses when idle", "Keeps memory", "Snapshots"],
    keyUrl: "https://dash.freestyle.sh/",
    keyHint: "In Freestyle, create an API key.",
    note: "Machines have 4 vCPU and 8 GB. A command runs for at most 5 minutes. Freestyle bills you directly.",
    paymentRequired: "Your Freestyle plan can't start another machine. Check your plan in Freestyle, then try again.",
  },
  sail: {
    label: "Sail",
    idPrefix: "sail:",
    summary: "Desktop and terminal, forks and snapshots",
    features: ["Desktop", "Terminal", "Forks", "Snapshots"],
    keyUrl: "https://app.sailresearch.com/",
    keyHint: "In Sail, open API Keys.",
    keyPrefix: "sk_",
    note: "A Sail key can manage everything on your Sail account. Sail bills you directly.",
    paymentRequired: "Sail won't start a machine until your Sail account's billing is sorted. Check it in Sail, then try again.",
  },
  boxcompute: {
    label: "BoxCompute",
    idPrefix: "bc:",
    summary: "Persistent disk, no desktop or forks",
    features: ["Persistent disk", "Stops when idle"],
    keyUrl: "https://app.boxcompute.ai/api-keys",
    keyHint: "Give it sandbox read, create, execute and delete access.",
    keyPrefix: "bc_live_",
    note: "Machines live in a BoxCompute workspace named Kael. A command runs for at most 15 minutes. BoxCompute bills you directly.",
    paymentRequired: "Your BoxCompute credit has run out. Add credit in BoxCompute, then try again.",
  },
  bruny: {
    label: "Bruny",
    idPrefix: "bruny:",
    summary: "Pauses when idle, no desktop or forks",
    features: ["Pauses when idle"],
    keyUrl: "https://app.bruny.dev/api-keys",
    keyHint: "Bruny needs a payment card on your account to start machines.",
    keyPrefix: "abx_",
    note: "Kael pauses idle Bruny machines so Bruny keeps them. Bruny bills you directly.",
    paymentRequired: "Bruny needs a payment card on your account before it starts machines. Add one in Bruny, then try again.",
  },
};

export const SANDBOX_PROVIDERS: Readonly<Record<SandboxBackendName, SandboxProvider>> = {
  boat: {
    label: "Boat",
    summary: "Desktop, browser, terminal and previews",
    features: ["Desktop", "Browser", "Terminal", "Previews", "Forks", "Snapshots"],
    note: "Connect with your Boat account. Boat bills you directly.",
  },
  ...API_KEY_PROVIDERS,
};

export const isApiKeyBackend = (backend: SandboxBackendName): backend is ApiKeyBackend => backend !== "boat";

export const API_KEY_BACKENDS: readonly ApiKeyBackend[] = SANDBOX_BACKENDS.filter(isApiKeyBackend);

export const usableSandboxBackend = (preferred: SandboxBackendName, connected: readonly SandboxBackendName[]): SandboxBackendName =>
  connected.includes(preferred) ? preferred : connected[0] ?? preferred;

export const perKeyBackend = <A>(make: (backend: ApiKeyBackend) => A): Record<ApiKeyBackend, A> => ({
  e2b: make("e2b"),
  daytona: make("daytona"),
  freestyle: make("freestyle"),
  sail: make("sail"),
  boxcompute: make("boxcompute"),
  bruny: make("bruny"),
});

export function sandboxBackendOf(sandboxId: string): SandboxBackendName {
  return API_KEY_BACKENDS.find((backend) => sandboxId.startsWith(API_KEY_PROVIDERS[backend].idPrefix)) ?? "boat";
}

export function prefixSandboxId(backend: ApiKeyBackend, native: string) {
  const { idPrefix } = API_KEY_PROVIDERS[backend];
  return native.startsWith(idPrefix) ? native : `${idPrefix}${native}`;
}

export function nativeSandboxId(backend: ApiKeyBackend, id: string) {
  const { idPrefix } = API_KEY_PROVIDERS[backend];
  return id.startsWith(idPrefix) ? id.slice(idPrefix.length) : id;
}

export function threadSandboxBackend(thread: { sandboxBackend?: SandboxBackendName; sandboxId?: string }) {
  return thread.sandboxBackend ?? (thread.sandboxId ? sandboxBackendOf(thread.sandboxId) : undefined);
}
