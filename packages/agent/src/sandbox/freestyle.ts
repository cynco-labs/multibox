import { freestyle, type FreestyleProvider } from "@opencoredev/sandbox-sdk/freestyle";
import { Schema } from "effect";

import { sdkBackend } from "./sdk-backend";
import { waitForMachine } from "./wait-for-machine";

export const FREESTYLE_IDLE_MINUTES = 10;
export const FREESTYLE_MAX_COMMAND_MS = 290_000;
const REQUEST_TIMEOUT_MS = 90_000;
const TOUCH_TIMEOUT_MS = 5_000;

const decodeMachine = Schema.decodeUnknownSync(Schema.Struct({ state: Schema.String }));

const RESTING: ReadonlySet<string> = new Set(["paused", "stopped"]);

export const freestyleProvider = (apiKey: string) => freestyle({ apiKey, requestTimeoutMs: REQUEST_TIMEOUT_MS });

const machineState = async (provider: FreestyleProvider, vmId: string) =>
  decodeMachine(await provider.api.request("GET", "/v5/vms/{vmId}", { params: { vmId } })).state;

export const freestyleBackend = () => sdkBackend({
  backend: "freestyle",
  provider: freestyleProvider,
  look: async (provider, vmId) => {
    const state = await machineState(provider, vmId);
    return { running: state === "running", rawState: state };
  },
  limits: { idleTimeoutMs: FREESTYLE_IDLE_MINUTES * 60_000 },
  homeIsMissing: true,
  maxCommandMs: FREESTYLE_MAX_COMMAND_MS,
  touch: (provider, vmId) => provider.api.request("POST", "/v5/vms/{vmId}/exec-await", {
    params: { vmId },
    body: { command: "true", timeoutMs: TOUCH_TIMEOUT_MS },
  }),
  wake: (provider, vmId) => waitForMachine({
    provider: "freestyle",
    sandboxId: vmId,
    state: () => machineState(provider, vmId),
    running: "running",
    resting: RESTING,
    start: () => provider.api.request("POST", "/v5/vms/{vmId}/start", { params: { vmId }, body: {} }),
  }),
  deleteSnapshot: (provider, id) => provider.api.request("DELETE", "/v5/snapshots/{id}", { params: { id } }),
});
