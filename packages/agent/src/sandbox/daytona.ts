import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import { daytona, type DaytonaProvider } from "@opencoredev/sandbox-sdk/daytona";
import { Schema } from "effect";

import { sdkBackend } from "./sdk-backend";
import { waitForMachine } from "./wait-for-machine";

export const DAYTONA_SNAPSHOT = "daytona-medium";
export const DAYTONA_IDLE_MINUTES = 5;
const CREATE_TIMEOUT_MS = 120_000;
const PORT_LINK_SECONDS = 60 * 60;

const Machine = Schema.Struct({ state: Schema.String });
const decodeMachine = Schema.decodeUnknownSync(Machine);
const decodeLink = Schema.decodeUnknownSync(Schema.Struct({ url: Schema.String }));
const decodeSnapshot = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));

const RESTING: ReadonlySet<string> = new Set(["stopped", "archived", "paused"]);
const BROKEN: ReadonlySet<string> = new Set(["error", "build_failed"]);
const DELETED: ReadonlySet<string> = new Set(["destroyed", "destroying"]);

export const daytonaProvider = (apiKey: string) => daytona({
  apiKey,
  snapshot: DAYTONA_SNAPSHOT,
  createTimeoutMs: CREATE_TIMEOUT_MS,
});

async function machineState(provider: DaytonaProvider, sandboxId: string) {
  const { state } = decodeMachine(await provider.api.request("GET", "/sandbox/{sandboxId}", { params: { sandboxId } }));
  if (DELETED.has(state)) throw new SdkError("This Daytona sandbox was deleted.", { code: "not_found", provider: "daytona", sandboxId });
  return state;
}

export const daytonaBackend = () => sdkBackend({
  backend: "daytona",
  provider: daytonaProvider,
  look: async (provider, sandboxId) => {
    const state = await machineState(provider, sandboxId);
    return { running: state === "started", rawState: state };
  },
  limits: { idleTimeoutMs: DAYTONA_IDLE_MINUTES * 60_000 },
  homeIsMissing: true,
  touch: (provider, sandboxId) => provider.api.request("POST", "/sandbox/{sandboxId}/last-activity", { params: { sandboxId } }),
  wake: (provider, sandboxId) => waitForMachine({
    provider: "daytona",
    sandboxId,
    state: () => machineState(provider, sandboxId),
    running: "started",
    resting: RESTING,
    broken: BROKEN,
    start: () => provider.api.request("POST", "/sandbox/{sandboxId}/start", { params: { sandboxId } }),
  }),
  deleteSnapshot: async (provider, name) => {
    const { id } = decodeSnapshot(await provider.api.request("GET", "/snapshots/{name}", { params: { name } }));
    await provider.api.request("DELETE", "/snapshots/{id}", { params: { id } });
  },
  portAccess: async (provider, sandboxId, port) => {
    const { url } = decodeLink(await provider.api.request("GET", "/sandbox/{sandboxId}/ports/{port}/signed-preview-url", {
      params: { sandboxId, port },
      query: { expiresInSeconds: PORT_LINK_SECONDS },
    }));
    return { url, headers: {} };
  },
});
