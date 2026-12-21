import { runConformance } from "@opencoredev/sandbox-sdk/testing";
import { describe, it } from "vite-plus/test";

import { makeSailClient } from "./sail-api";
import { sailProvider } from "./sail-provider";

const apiKey = process.env.SAIL_API_KEY;

if (apiKey) {
  runConformance(() => sailProvider(makeSailClient({ apiKey })), {
    live: true,
    timeoutMs: 240_000,
    snapshotExpiry: "honored",
    unsupported: {
      previews: "Kael keeps Sail listeners closed until they can be made private.",
      httpProbe: "Kael keeps Sail listeners closed until they can be made private.",
    },
  });
} else {
  describe("Sail provider against a real Sailbox", () => {
    it.skip("needs SAIL_API_KEY", () => undefined);
  });
}
