import wasmUrl from "./app.wasm?url";

type Call = (...values: (number | bigint)[]) => unknown;

function isCall(value: WebAssembly.ExportValue | undefined): value is Call {
  return typeof value === "function";
}

export class BloodModule {
  private readonly memory: WebAssembly.Memory;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(private readonly exports: WebAssembly.Exports) {
    if (!(exports.memory instanceof WebAssembly.Memory)) throw new Error("The app module has no memory");
    this.memory = exports.memory;
  }

  open(screen: string) {
    const page = this.lend([screen], (name) => this.call("app_open", ...name));
    if (typeof page !== "bigint") throw new Error(`The app module did not open ${screen}`);
    return page;
  }

  hear(page: bigint, element: number, event: string, value: string) {
    this.lend([event, value], (sent) => this.call("app_hear", page, element, ...sent));
  }

  answer(page: bigint, wait: number, ok: boolean, value: string) {
    const read = this.lend([value], (sent) => this.call("app_answer", page, wait, Number(ok), ...sent));
    if (read !== 1) throw new Error("A screen could not read an answer");
  }

  edits(page: bigint): unknown {
    const length = Number(this.call("app_editing", page));
    if (length === 0) return [];
    const at = this.reserve(length);
    try {
      this.call("app_edited", page, at, length);
      return JSON.parse(`[${this.decoder.decode(new Uint8Array(this.memory.buffer, at, length))}]`);
    } finally {
      this.call("blood_free", at, length);
    }
  }

  close(page: bigint) {
    this.call("app_close", page);
  }

  private lend(texts: string[], use: (sent: number[]) => unknown) {
    const lent = texts.map((text) => {
      const bytes = this.encoder.encode(text);
      const at = bytes.length ? this.reserve(bytes.length) : 0;
      new Uint8Array(this.memory.buffer, at, bytes.length).set(bytes);
      return [at, bytes.length] as const;
    });
    try {
      return use(lent.flat());
    } finally {
      for (const [at, length] of lent) if (length) this.call("blood_free", at, length);
    }
  }

  private reserve(bytes: number) {
    const at = Number(this.call("blood_alloc", bytes, 1)) >>> 0;
    if (at === 0) throw new Error("The app module is out of memory");
    return at;
  }

  private call(name: string, ...values: (number | bigint)[]) {
    const found = this.exports[name];
    if (!isCall(found)) throw new Error(`The app module has no ${name}`);
    return found(...values);
  }
}

let loading: Promise<BloodModule> | null = null;

async function load() {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`The app module answered ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return new BloodModule(instance.exports);
}

export function bloodModule() {
  loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

export function discardBloodModule() {
  loading = null;
}
