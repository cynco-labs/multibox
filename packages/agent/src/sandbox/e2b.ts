import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import { e2b, type E2BProvider } from "@opencoredev/sandbox-sdk/e2b";
import { Effect, Schema } from "effect";

import { LenientOptional } from "../internal/schema";
import { apiKeyCall } from "./api-keys";
import { type MachineState, sdkBackend } from "./sdk-backend";

export const E2B_ACTIVE_SECONDS = 5 * 60;
export const E2B_TEMPLATE = "kael";
const STOCK_TEMPLATE = "base";
const TEMPLATE_SIZE = { cpu: 4, memoryMb: 8192 };
const TEMPLATE_BUILD_TIMEOUT_MS = 9 * 60_000;
const REQUEST_TIMEOUT_MS = 90_000;

export const E2BMachine = Schema.Struct({ state: LenientOptional(Schema.String) });
const decodeMachine = Schema.decodeUnknownSync(E2BMachine);

export const e2bProvider = (apiKey: string) => e2b({
  apiKey,
  autoPause: true,
  public: false,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
});

export async function lookAtE2BMachine(provider: E2BProvider, sandboxId: string): Promise<MachineState> {
  const { state } = decodeMachine(await provider.api.request("GET", "/sandboxes/{sandboxId}", { params: { sandboxId } }));
  return { running: state === "running", rawState: state };
}

const missingTemplate = (error: unknown) =>
  error instanceof SdkError && (error.code === "not_found" || error.code === "invalid_argument");

export const e2bBackend = () => sdkBackend({
  backend: "e2b",
  provider: e2bProvider,
  look: lookAtE2BMachine,
  limits: { timeoutMs: E2B_ACTIVE_SECONDS * 1000 },
  touchOnStart: true,
  touch: (provider, sandboxId) => provider.api.request("POST", "/sandboxes/{sandboxId}/timeout", {
    params: { sandboxId },
    body: { timeout: E2B_ACTIVE_SECONDS },
  }),
  create: async (provider, input) => {
    if (input.from) return provider.create(input);
    try {
      return await provider.create({ ...input, from: E2B_TEMPLATE });
    } catch (error) {
      if (!missingTemplate(error)) throw error;
      return provider.create({ ...input, from: STOCK_TEMPLATE });
    }
  },
  deleteSnapshot: (provider, ref) => provider.deleteSnapshot(ref),
  portAccess: async (provider, sandboxId, port) => {
    const { url, headers = {} } = await provider.previewUrl(sandboxId, port);
    return { url, headers };
  },
});

export const buildE2bTemplate = Effect.fn("E2B.buildTemplate")(function* (apiKey: string) {
  const provider = e2bProvider(apiKey);
  yield* apiKeyCall("e2b")(undefined, () => provider.buildTemplate({
    name: E2B_TEMPLATE,
    size: TEMPLATE_SIZE,
    run: ["command -v rg >/dev/null || (apt-get update -qq && apt-get install -y -qq --no-install-recommends ripgrep)"],
  }, { timeoutMs: TEMPLATE_BUILD_TIMEOUT_MS }));
});
