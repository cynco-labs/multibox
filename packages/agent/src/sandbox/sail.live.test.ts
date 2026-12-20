import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { bashTool } from "../harness/bash-tool";
import { editTool } from "../harness/edit-tool";
import { makeFileLocks } from "../harness/file-locks";
import { readTool } from "../harness/read-tool";
import { writeTool } from "../harness/write-tool";
import { SANDBOX_HOME } from "./repo-path";
import { withSandboxApiKeys } from "./api-keys";
import { Sandboxes } from "./sandboxes";

const apiKey = process.env.SAIL_API_KEY;
const labels = { "multibox-project-id": "live-test" };

describe.skipIf(!apiKey)("Sandboxes on a real Sailbox", () => {
  it.live("runs the agent's tools, snapshots, forks and deletes a Sail machine", () => {
    const created: string[] = [];
    let checkpoint: string | undefined;
    return Effect.gen(function* () {
      const sandboxes = yield* Sandboxes;
      const machine = yield* sandboxes.create({ backend: "sail", labels });
      created.push(machine.id);
      expect(machine.id.startsWith("sail:sb_")).toBe(true);
      expect(machine.labels).toEqual(labels);

      const session = yield* sandboxes.session({ sandboxId: machine.id, workDir: SANDBOX_HOME });
      const locks = makeFileLocks();
      const bash = yield* bashTool(session).call({ command: "pwd; echo \"home=$HOME\"; git --version >/dev/null && echo git-ok" }, "t1");
      expect(bash).toContain(SANDBOX_HOME);
      expect(bash).toContain(`home=${SANDBOX_HOME}`);
      expect(bash).toContain("git-ok");
      yield* writeTool(session, locks).call({ path: "notes.md", content: "hello\nworld\n" }, "t2");
      yield* editTool(session, locks).call({ path: "notes.md", edits: [{ oldText: "world", newText: "sail" }] }, "t3");
      expect(yield* readTool(session).call({ path: "notes.md" }, "t4")).toContain("sail");
      expect(new TextDecoder().decode(yield* sandboxes.readFile(machine.id, `${SANDBOX_HOME}/notes.md`))).toBe("hello\nsail\n");
      const failing = yield* bashTool(session).call({ command: "echo before; exit 4" }, "t5").pipe(Effect.flip);
      expect(failing.message).toContain("exited with code 4");

      expect((yield* sandboxes.status(machine.id)).status).toBe("started");
      expect((yield* sandboxes.inspect(machine.id)).id).toBe(machine.id);
      const stream = yield* sandboxes.streamUrl(machine.id, "desktop").pipe(Effect.flip);
      expect(stream.reason._tag).toBe("SandboxRefused");

      checkpoint = yield* sandboxes.snapshot(machine.id, "live-test");
      expect(checkpoint.startsWith("sail:sbcp_")).toBe(true);
      const restored = yield* sandboxes.create({ backend: "sail", snapshot: checkpoint, labels });
      created.push(restored.id);
      expect(new TextDecoder().decode(yield* sandboxes.readFile(restored.id, `${SANDBOX_HOME}/notes.md`))).toBe("hello\nsail\n");

      const fork = yield* sandboxes.fork(machine.id, { labels });
      created.push(fork.id);
      expect(fork.labels).toEqual(labels);
      const forkSession = yield* sandboxes.session({ sandboxId: fork.id, workDir: SANDBOX_HOME });
      expect(yield* bashTool(forkSession).call({ command: "cat notes.md" }, "t6")).toContain("sail");

      yield* sandboxes.delete(fork.id);
      expect(yield* sandboxes.status(fork.id)).toEqual({ status: "unknown", rawState: "deleted" });
      const gone = yield* sandboxes.start(fork.id).pipe(Effect.flip);
      expect(gone.reason._tag).toBe("SandboxNotFound");
    }).pipe(
      Effect.ensuring(Effect.gen(function* () {
        const sandboxes = yield* Sandboxes;
        for (const id of created) yield* sandboxes.delete(id).pipe(Effect.ignore);
        if (checkpoint) yield* sandboxes.deleteSnapshot(checkpoint).pipe(Effect.ignore);
      })),
      withSandboxApiKeys((backend) => Effect.succeed(backend === "sail" ? Option.fromNullishOr(apiKey) : Option.none())),
      Effect.provide(Sandboxes.layer),
    );
  }, 600_000);
});
