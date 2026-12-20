import { describe, expect, it } from "@effect/vitest";
import type { ApiKeyBackend } from "@multibox/shared/sandbox-backends";
import { Effect, Option } from "effect";

import { bashTool } from "../harness/bash-tool";
import { editTool } from "../harness/edit-tool";
import { makeFileLocks } from "../harness/file-locks";
import { readTool } from "../harness/read-tool";
import { writeTool } from "../harness/write-tool";
import { withSandboxApiKeys } from "./api-keys";
import { makeBoxComputeClient } from "./boxcompute-api";
import { brunyProvider, pauseIdleBrunySandboxes } from "./bruny";
import { SANDBOX_HOME } from "./repo-path";
import { Sandboxes } from "./sandboxes";

const keys: Record<Exclude<ApiKeyBackend, "sail">, string | undefined> = {
  boxcompute: process.env.BOXCOMPUTE_API_KEY,
  bruny: process.env.BRUNY_API_KEY,
};
const labels = { "multibox-project-id": "live-test" };

const stopped: Record<Exclude<ApiKeyBackend, "sail">, (apiKey: string, sandboxId: string) => Promise<unknown>> = {
  boxcompute: (apiKey, sandboxId) => makeBoxComputeClient({ apiKey }).json("POST", `/sandboxes/${sandboxId.slice("bc:".length)}/stop`, { body: {} }),
  bruny: (apiKey, sandboxId) => brunyProvider(apiKey).api.request("POST", "/sandboxes/{sandboxId}/pause", {
    params: { sandboxId: sandboxId.slice("bruny:".length) },
    body: {},
  }),
};

for (const backend of ["boxcompute", "bruny"] as const) {
  const apiKey = keys[backend];
  describe.skipIf(!apiKey)(`Sandboxes on a real ${backend} machine`, () => {
    it.live("runs the agent's tools, keeps files across a stop, refuses what it lacks and deletes the machine", () => {
      const created: string[] = [];
      return Effect.gen(function* () {
        const sandboxes = yield* Sandboxes;
        const machine = yield* sandboxes.create({ backend, labels });
        created.push(machine.id);
        expect(machine.id.startsWith(backend === "boxcompute" ? "bc:" : "bruny:")).toBe(true);
        expect(machine.labels).toEqual(labels);

        const session = yield* sandboxes.session({ sandboxId: machine.id, workDir: SANDBOX_HOME });
        const locks = makeFileLocks();
        const bash = yield* bashTool(session).call({ command: "pwd; echo \"home=$HOME\"; git --version >/dev/null && echo git-ok; echo é" }, "t1");
        expect(bash).toContain(SANDBOX_HOME);
        expect(bash).toContain(`home=${SANDBOX_HOME}`);
        expect(bash).toContain("git-ok");
        expect(bash).toContain("é");
        yield* writeTool(session, locks).call({ path: "notes.md", content: "hello\nworld\n" }, "t2");
        yield* editTool(session, locks).call({ path: "notes.md", edits: [{ oldText: "world", newText: backend }] }, "t3");
        expect(yield* readTool(session).call({ path: "notes.md" }, "t4")).toContain(backend);
        expect(new TextDecoder().decode(yield* sandboxes.readFile(machine.id, `${SANDBOX_HOME}/notes.md`))).toBe(`hello\n${backend}\n`);
        const failing = yield* bashTool(session).call({ command: "echo before; exit 4" }, "t5").pipe(Effect.flip);
        expect(failing.message).toContain("exited with code 4");
        yield* session.sandbox.keepAlive;

        expect((yield* sandboxes.status(machine.id)).status).toBe("started");
        expect((yield* sandboxes.inspect(machine.id)).id).toBe(machine.id);
        expect((yield* sandboxes.fork(machine.id).pipe(Effect.flip)).reason._tag).toBe("SandboxRefused");
        expect((yield* sandboxes.streamUrl(machine.id, "desktop").pipe(Effect.flip)).reason._tag).toBe("SandboxRefused");

        yield* Effect.promise(() => stopped[backend](apiKey ?? "", machine.id));
        expect((yield* sandboxes.status(machine.id)).status).toBe("stopped");
        expect((yield* sandboxes.inspect(machine.id).pipe(Effect.flip)).reason._tag).toBe("SandboxRuntimeNotStartedError");
        const restarted = yield* sandboxes.start(machine.id);
        const again = yield* sandboxes.session({ sandboxId: restarted.id, workDir: SANDBOX_HOME });
        expect(yield* bashTool(again).call({ command: "cat notes.md" }, "t6")).toContain(backend);

        if (backend === "bruny") expect(yield* pauseIdleBrunySandboxes(apiKey ?? "")).toBe(0);

        yield* sandboxes.delete(machine.id);
        expect(yield* sandboxes.status(machine.id)).toEqual({ status: "unknown", rawState: "deleted" });
      }).pipe(
        Effect.ensuring(Effect.gen(function* () {
          const sandboxes = yield* Sandboxes;
          for (const id of created) yield* sandboxes.delete(id).pipe(Effect.ignore);
        })),
        withSandboxApiKeys((asked) => Effect.succeed(asked === backend ? Option.fromNullishOr(apiKey) : Option.none())),
        Effect.provide(Sandboxes.layer),
      );
    }, 900_000);
  });
}
