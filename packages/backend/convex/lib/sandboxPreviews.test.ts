import { describe, expect, it } from "@effect/vitest";

import { terminalCommand } from "./sandboxPreviews";

describe("terminal previews", () => {
  it("starts one loopback ttyd with a clean environment and a fresh hosted-port token", () => {
    const command = terminalCommand("hosted");
    expect(command).toContain("--port 7681 --interface lo --writable --url-arg");
    expect(command).toContain(`cd -- "$1" 2>/dev/null || cd ~;`);
    expect(command).toContain(". /home/user/.multibox/env");
    expect(command).toContain("sha256sum -c -");
    expect(command).toContain("setsid env -i HOME=/home/user ");
    expect(command).toContain("--exit-no-conn");
    expect(command).toContain("ss -Htn state established '( sport = :7681 )'");
    expect(command.indexOf("if ! host hide 7681")).toBeLessThan(command.indexOf("setsid env -i"));
    expect(command).not.toContain("$HOME");
    expect(command.indexOf("unset")).toBeLessThan(command.indexOf("set -eu"));
    expect(command.indexOf("flock 9")).toBeLessThan(command.indexOf("host hide 7681"));
    expect(command).toContain("2>&1 9>&- &");
  });

  it("leaves Boat's port command out on machines Kael reaches through its relay", () => {
    const command = terminalCommand("relayed");
    expect(command).not.toContain("host hide");
    expect(command).toContain("--port 7681 --interface lo --writable --url-arg");
  });
});
