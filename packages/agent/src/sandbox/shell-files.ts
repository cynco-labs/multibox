import { SandboxError as SdkError, type ErrorCode, type FileInfo } from "@opencoredev/sandbox-sdk/provider";

import { shellQuote } from "./shell";

export interface ShellResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type Shell = (id: string, command: string) => Promise<ShellResult>;

const FIND_ENTRY = `-printf '%y\\t%s\\t%T@\\t%p\\0'`;

function fileInfo(entry: string): FileInfo {
  const [kind = "", bytes = "0", modified = "0", ...rest] = entry.split("\t");
  return {
    path: rest.join("\t"),
    type: kind === "d" ? "directory" : kind === "l" ? "symlink" : "file",
    size: Number(bytes),
    modifiedAt: Math.round(Number(modified) * 1000),
  };
}

const exists = (path: string) => `{ [ -e ${shellQuote(path)} ] || [ -L ${shellQuote(path)} ] || exit 2; }`;

export function shellFiles(provider: string, shell: Shell) {
  const failure = (message: string, code: ErrorCode, sandboxId: string) =>
    new SdkError(message, { code, provider, sandboxId, retryable: false });

  const run = async (id: string, path: string, command: string) => {
    const result = await shell(id, command);
    if (result.code === 0) return result.stdout;
    if (result.code === 2) throw failure(`There is no file at ${path}.`, "file_not_found", id);
    if (result.code === 3) throw failure(`${path} is not a directory.`, "invalid_argument", id);
    throw failure(`Could not access ${path}: ${result.stderr.trim() || `exit ${result.code}`}`, "provider", id);
  };

  return {
    list: async (id: string, path: string) => {
      const quoted = shellQuote(path);
      const output = await run(id, path, `${exists(path)}; [ -d ${quoted} ] || exit 3; find ${quoted} -mindepth 1 -maxdepth 1 ${FIND_ENTRY}`);
      return output.split("\0").filter(Boolean).map(fileInfo);
    },
    stat: async (id: string, path: string) => {
      const output = await run(id, path, `${exists(path)}; find ${shellQuote(path)} -maxdepth 0 ${FIND_ENTRY}`);
      return fileInfo(output.split("\0")[0] ?? "");
    },
    remove: async (id: string, path: string, options: { recursive: boolean }) => {
      await run(id, path, `${exists(path)}; rm ${options.recursive ? "-rf" : "-f"} -- ${shellQuote(path)}`);
    },
    mkdir: async (id: string, path: string) => {
      await run(id, path, `mkdir -p -- ${shellQuote(path)}`);
    },
  };
}
