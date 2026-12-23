import wasmUrl from "./landing.wasm?url";

type Call = (...values: (number | bigint)[]) => unknown;

function isCall(value: WebAssembly.ExportValue | undefined): value is Call {
  return typeof value === "function";
}

export class Module {
  private readonly memory: WebAssembly.Memory;
  private readonly calls: ReadonlyMap<string, Call>;
  private readonly decoder = new TextDecoder();
  private page = 0n;
  private room = { at: 0, bytes: 0 };

  private constructor(exports: WebAssembly.Exports) {
    if (!(exports.memory instanceof WebAssembly.Memory)) throw new Error("The landing module has no memory");
    this.memory = exports.memory;
    const calls = new Map<string, Call>();
    for (const [name, value] of Object.entries(exports)) if (isCall(value)) calls.set(name, value);
    this.calls = calls;
  }

  static async open(reduced: boolean, day: boolean, signal: AbortSignal) {
    const response = await fetch(wasmUrl, { signal });
    if (!response.ok) throw new Error(`The landing module answered ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    const module = new Module(instance.exports);
    const page = module.invoke("kael_open", Number(reduced), Number(day));
    if (typeof page !== "bigint") throw new Error("The landing module did not open");
    module.page = page;
    return module;
  }

  call(name: string, ...values: number[]) {
    return Number(this.invoke(name, this.page, ...values) ?? 0);
  }

  drawing() {
    const words = this.call("kael_drawing");
    if (words === 0) return null;
    const at = this.reserve(words * 4);
    this.invoke("kael_drawn", this.page, at, words);
    return new Uint32Array(this.memory.buffer, at, words);
  }

  edits() {
    const bytes = this.call("kael_editing");
    if (bytes === 0) return "";
    const at = this.reserve(bytes);
    this.invoke("kael_edited", this.page, at, bytes);
    return this.decoder.decode(new Uint8Array(this.memory.buffer, at, bytes));
  }

  private invoke(name: string, ...values: (number | bigint)[]) {
    const call = this.calls.get(name);
    if (!call) throw new Error(`The landing module has no ${name}`);
    return call(...values);
  }

  private reserve(bytes: number) {
    if (bytes > this.room.bytes) {
      if (this.room.bytes) this.invoke("blood_free", this.room.at, this.room.bytes);
      const size = bytes * 2;
      this.room = { at: Number(this.invoke("blood_alloc", size, 16)) >>> 0, bytes: size };
    }
    return this.room.at;
  }
}
