import { prefixSandboxId } from "@kael/shared/sandbox-backends";
import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import { e2b, type E2BProvider } from "@opencoredev/sandbox-sdk/e2b";
import { Clock, Effect, Schema } from "effect";

import { LenientOptional } from "../internal/schema";
import { apiKeyCall } from "./api-keys";
import { E2BMachine, lookAtE2BMachine } from "./e2b";
import { kaelLabels, sdkBackend } from "./sdk-backend";

export const BRUNY_API = "https://app.bruny.dev/e2b-api";
export const BRUNY_DOMAIN = "bruny.link";
export const BRUNY_TEMPLATE = "medium-8g";
export const BRUNY_ACTIVE_SECONDS = 15 * 60;
export const BRUNY_PAUSE_MARGIN_MS = 6 * 60_000;

const LIST_PAGE = 100;
const REQUEST_TIMEOUT_MS = 90_000;

const ListedMachine = Schema.Struct({
  ...E2BMachine.fields,
  sandboxID: Schema.String,
  metadata: LenientOptional(Schema.Record(Schema.String, Schema.String)),
  endAt: LenientOptional(Schema.String),
});
type ListedMachine = typeof ListedMachine.Type;
const decodeMachines = Schema.decodeUnknownSync(Schema.Array(ListedMachine));

export const brunyProvider = (apiKey: string) => e2b({
  apiKey,
  apiUrl: BRUNY_API,
  domain: BRUNY_DOMAIN,
  template: BRUNY_TEMPLATE,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
});

const brunyCall = apiKeyCall("bruny");

export const brunyBackend = () => sdkBackend({
  backend: "bruny",
  provider: brunyProvider,
  look: lookAtE2BMachine,
  touchOnStart: true,
  touch: (provider, sandboxId) => provider.api.request("POST", "/sandboxes/{sandboxId}/timeout", {
    params: { sandboxId },
    body: { timeout: BRUNY_ACTIVE_SECONDS },
  }),
});

const idleSince = (box: ListedMachine, now: number) => {
  const endAt = box.endAt ? Date.parse(box.endAt) : Number.NaN;
  return Number.isFinite(endAt) && endAt - now < BRUNY_PAUSE_MARGIN_MS;
};

async function runningKaelSandboxes(provider: E2BProvider) {
  const boxes: ListedMachine[] = [];
  let nextToken: string | undefined;
  do {
    const response = await provider.api.fetch("GET", "/v2/sandboxes", {
      query: { state: "running", limit: LIST_PAGE, nextToken },
    });
    boxes.push(...decodeMachines(await response.json()));
    nextToken = response.headers.get("x-next-token") ?? undefined;
  } while (nextToken);
  return boxes.filter((box) => box.state !== "paused" && Object.keys(kaelLabels(box.metadata ?? {})).length > 0);
}

export const pauseIdleBrunySandboxes = Effect.fn("Bruny.pauseIdleSandboxes")(function* (apiKey: string) {
  const provider = brunyProvider(apiKey);
  const now = yield* Clock.currentTimeMillis;
  const idle = (yield* brunyCall(undefined, () => runningKaelSandboxes(provider))).filter((box) => idleSince(box, now));
  yield* Effect.forEach(idle, (box) => brunyCall(prefixSandboxId("bruny", box.sandboxID), async () => {
    try {
      await provider.api.request("POST", "/sandboxes/{sandboxId}/pause", { params: { sandboxId: box.sandboxID }, body: {} });
    } catch (error) {
      if (!(error instanceof SdkError && /\(HTTP 409\b/.test(error.message))) throw error;
    }
  }).pipe(Effect.catch((error) => Effect.logWarning("Could not pause an idle Bruny sandbox", error))), { concurrency: 4, discard: true });
  return idle.length;
});
