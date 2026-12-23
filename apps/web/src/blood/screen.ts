import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { ConvexError, convexToJson, jsonToConvex, type JSONValue, type Value } from "convex/values";

import { fetchJson, FetchJsonError } from "#/lib/fetch-json";

import type { BloodModule } from "./module";

type Fields = Record<string, Value>;

export type Facts = Readonly<Record<string, JSONValue>>;
export type Asks = Readonly<Record<string, (value: string) => void | Promise<unknown>>>;

export interface ScreenPage {
  convex: ConvexReactClient | null;
  facts: Facts;
  asks: Asks;
  onParts: (parts: ReadonlyMap<string, Element>) => void;
  onFailure: (error: Error) => void;
}

const MINUTE = 60_000;
const SVG = "http://www.w3.org/2000/svg";
const SVG_TAGS = new Set(["svg", "path"]);

function isField(node: unknown): node is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement;
}

function isTick(node: unknown): node is HTMLInputElement {
  return node instanceof HTMLInputElement && (node.type === "checkbox" || node.type === "radio");
}

function messageOf(error: unknown, sorry: string) {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") return data.message;
  }
  return error instanceof Error && error.message ? error.message : sorry;
}

function failureOf(error: unknown, sorry = "") {
  return JSON.stringify({ status: error instanceof FetchJsonError ? error.status : 0, message: messageOf(error, sorry) });
}

function menuButton(node: EventTarget | null) {
  return node instanceof HTMLElement ? node.closest<HTMLElement>('[aria-haspopup="menu"]') : null;
}

function menuItems(menu: Element) {
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
}

function isFields(value: Value): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof ArrayBuffer);
}

function fieldsFrom(json: JSONValue): Fields {
  const value = jsonToConvex(json);
  if (!isFields(value)) throw new Error("A screen sent arguments that are not an object");
  return value;
}

function isJson(value: unknown): value is JSONValue {
  return value !== undefined && typeof value !== "function" && typeof value !== "symbol";
}

class Edit {
  constructor(private readonly parts: unknown[]) {}

  text(at: number) {
    const part = this.parts[at];
    if (typeof part !== "string") throw new Error(`A screen sent an edit without text at ${at}`);
    return part;
  }

  id(at: number) {
    const part = this.parts[at];
    if (typeof part !== "number") throw new Error(`A screen sent an edit without a number at ${at}`);
    return part;
  }

  json(at: number) {
    const part = this.parts[at];
    if (!isJson(part)) throw new Error(`A screen sent an edit without arguments at ${at}`);
    return part;
  }

  fields(at: number) {
    return fieldsFrom(this.json(at));
  }
}

export class BloodScreenHost {
  private readonly screen: bigint;
  private readonly nodes = new Map<number, Node>();
  private readonly ids = new WeakMap<Node, number>();
  private readonly stops: (() => void)[] = [];
  private readonly followed = new Map<string, { wait: number; told: string }>();
  private readonly dialogs = new Set<HTMLDialogElement>();
  private readonly parts = new Map<string, Element>();
  private partsChanged = false;
  private readonly ticked = new WeakSet<HTMLInputElement>();
  private focusing: HTMLElement | undefined;
  private readonly waiting: (() => void)[] = [];
  private busy = false;
  private closed = false;

  constructor(
    name: string,
    private readonly root: HTMLElement,
    private readonly module: BloodModule,
    private page: ScreenPage,
  ) {
    this.nodes.set(0, root);
    root.addEventListener("keydown", this.holdEscape);
    root.addEventListener("keydown", this.moveInMenu);
    root.addEventListener("toggle", this.enterMenu, true);
    this.screen = module.open(name);
    this.run(() => this.apply());
  }

  update(page: ScreenPage) {
    this.page = page;
    for (const fact of this.followed.keys()) this.tell(fact);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const stop of this.stops) stop();
    this.root.removeEventListener("keydown", this.holdEscape);
    this.root.removeEventListener("keydown", this.moveInMenu);
    this.root.removeEventListener("toggle", this.enterMenu, true);
    this.root.replaceChildren();
    this.module.close(this.screen);
  }

  private answer(wait: number, ok: boolean, value: string) {
    if (!this.closed) this.send(() => this.module.answer(this.screen, wait, ok, value));
  }

  private send(deliver: () => void) {
    this.waiting.push(deliver);
    if (!this.busy) this.run(() => undefined);
  }

  private run(first: () => void) {
    this.busy = true;
    try {
      first();
      for (let next = this.waiting.shift(); next && !this.closed; next = this.waiting.shift()) {
        next();
        this.apply();
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
    }
  }

  private fail(error: unknown) {
    if (this.closed) return;
    this.closed = true;
    for (const stop of this.stops) stop();
    this.page.onFailure(error instanceof Error ? error : new Error(String(error)));
  }

  private apply() {
    const edits = this.module.edits(this.screen);
    if (!Array.isArray(edits)) throw new Error("A screen sent something other than edits");
    for (const parts of edits) if (Array.isArray(parts)) this.edit(new Edit(parts));
    for (const dialog of this.dialogs) if (dialog.isConnected && !dialog.open) dialog.showModal();
    this.focusing?.focus();
    this.focusing = undefined;
    if (this.partsChanged) this.page.onParts(new Map(this.parts));
    this.partsChanged = false;
  }

  private edit(edit: Edit) {
    switch (edit.text(0)) {
      case "make":
        return this.make(edit.id(1), edit.text(2), edit.text(3));
      case "text":
        this.node(edit.id(1)).textContent = edit.text(2);
        return;
      case "set":
        return this.set(this.element(edit.id(1)), edit.text(2), edit.text(3));
      case "drop":
        return this.drop(this.element(edit.id(1)), edit.text(2));
      case "put":
        this.node(edit.id(1)).insertBefore(this.node(edit.id(2)), edit.id(3) ? this.node(edit.id(3)) : null);
        return;
      case "cut":
        return this.cut(this.node(edit.id(1)));
      case "hear":
        this.element(edit.id(1)).addEventListener(edit.text(2), this.hear);
        return;
      case "deaf":
        this.element(edit.id(1)).removeEventListener(edit.text(2), this.hear);
        return;
      case "watch":
        return this.watch(edit.text(1), edit.fields(2), edit.id(3));
      case "save":
        return this.save(edit.text(1), edit.fields(2), edit.fields(3), edit.text(4), edit.id(5));
      case "run":
        return this.runOnConvex(edit.text(1), edit.text(2), edit.fields(3), edit.text(4), edit.id(5));
      case "fetch":
        return this.fetch(edit.text(1), edit.text(2), edit.json(3), edit.text(4), edit.id(5));
      case "follow":
        return this.follow(edit.text(1), edit.id(2));
      case "ask":
        void this.ask(edit.text(1), edit.text(2));
        return;
      case "call":
        return this.call(edit.text(1), edit.text(2), edit.id(3));
      case "after":
        return this.after(edit.id(1), edit.id(2));
      default:
        throw new Error(`A screen asked for an unknown edit: ${edit.text(0)}`);
    }
  }

  private node(id: number) {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`A screen named an element that is not there: ${id}`);
    return node;
  }

  private element(id: number) {
    const node = this.node(id);
    if (!(node instanceof Element)) throw new Error(`A screen named something that is not an element: ${id}`);
    return node;
  }

  private make(id: number, tag: string, text: string) {
    const node = !tag ? document.createTextNode(text) : SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag);
    this.nodes.set(id, node);
    this.ids.set(node, id);
  }

  private set(element: Element, name: string, value: string) {
    if (name === "value" && isField(element) && !isTick(element)) {
      if (element.value !== value) element.value = value;
    } else if (name === "checked" && isTick(element)) {
      this.ticked.add(element);
      element.checked = true;
    } else if (name === "autofocus" && element instanceof HTMLElement) this.focusing = element;
    else if (name === "modal" && element instanceof HTMLDialogElement) this.dialogs.add(element);
    else if (name === "part") {
      this.parts.set(value, element);
      this.partsChanged = true;
    } else element.setAttribute(name, value);
  }

  private drop(element: Element, name: string) {
    if (name === "value" && isField(element) && !isTick(element)) element.value = "";
    else if (name === "checked" && isTick(element)) {
      this.ticked.delete(element);
      element.checked = false;
    } else element.removeAttribute(name);
  }

  private cut(node: Node) {
    if (node instanceof HTMLDialogElement && node.open) node.close();
    node.parentNode?.removeChild(node);
    const forget = (gone: Node) => {
      const id = this.ids.get(gone);
      if (id !== undefined) this.nodes.delete(id);
      if (gone instanceof HTMLDialogElement) this.dialogs.delete(gone);
      for (const [name, place] of this.parts) {
        if (place !== gone) continue;
        this.parts.delete(name);
        this.partsChanged = true;
      }
      gone.childNodes.forEach(forget);
    };
    forget(node);
  }

  private readonly holdEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && (this.root.querySelector("dialog[open]") ?? this.root.querySelector(":popover-open"))) event.stopPropagation();
  };

  private readonly enterMenu = (event: Event) => {
    const menu = event.target;
    if (menu instanceof HTMLElement && menu.role === "menu" && "newState" in event && event.newState === "open") menuItems(menu)[0]?.focus();
  };

  private readonly moveInMenu = (event: KeyboardEvent) => {
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
    const menu = target.closest('[role="menu"]');
    if (!menu) {
      const button = event.key === "ArrowDown" ? menuButton(target) : null;
      if (!button) return;
      event.preventDefault();
      button.click();
      return;
    }
    const items = menuItems(menu);
    const at = items.indexOf(target);
    const next = { ArrowDown: (at + 1) % items.length, ArrowUp: (at < 1 ? items.length : at) - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  };

  private readonly hear = (event: Event) => {
    const target = event.currentTarget;
    if (this.closed || !(target instanceof Element)) return;
    if (target instanceof HTMLAnchorElement && event instanceof MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
    }
    const id = this.ids.get(target);
    if (id === undefined) return;
    if (event.type === "submit" || event.type === "cancel") event.preventDefault();
    if (target instanceof HTMLDialogElement && event.target !== target) return;
    const value = isTick(target) ? String(target.checked) : isField(target) ? target.value : "";
    this.send(() => this.module.hear(this.screen, id, event.type, value));
    if (isTick(target)) this.restoreTicks();
  };

  private restoreTicks() {
    for (const input of this.root.querySelectorAll("input")) if (isTick(input) && this.ids.has(input)) input.checked = this.ticked.has(input);
  }

  private watch(query: string, args: Fields, wait: number) {
    if (!this.page.convex) return;
    const watch = this.page.convex.watchQuery(makeFunctionReference<"query", Fields, Value>(query), args);
    const read = () => {
      if (this.closed) return;
      try {
        const result = watch.localQueryResult();
        if (result !== undefined) this.answer(wait, true, JSON.stringify(convexToJson(result)));
      } catch (error) {
        this.fail(error);
      }
    };
    this.stops.push(watch.onUpdate(read));
    read();
  }

  private save(mutation: string, args: Fields, shown: Fields, query: string, wait: number) {
    if (!this.page.convex) return;
    const saved = makeFunctionReference<"query", Fields, Value>(query);
    this.page.convex
      .mutation(makeFunctionReference<"mutation", Fields, Value>(mutation), args, {
        optimisticUpdate: (store) => {
          const current = store.getQuery(saved, {});
          if (current !== undefined && isFields(current)) store.setQuery(saved, {}, { ...current, ...shown });
        },
      })
      .then(() => this.answer(wait, true, "null"), (error: unknown) => this.answer(wait, false, failureOf(error)));
  }

  private runOnConvex(kind: string, name: string, args: Fields, sorry: string, wait: number) {
    const { convex } = this.page;
    if (!convex) return;
    const running = kind === "action"
      ? convex.action(makeFunctionReference<"action", Fields, Value>(name), args)
      : convex.mutation(makeFunctionReference<"mutation", Fields, Value>(name), args);
    running.then(
      (result) => this.answer(wait, true, JSON.stringify(convexToJson(result ?? null))),
      (error: unknown) => this.answer(wait, false, failureOf(error, sorry)),
    );
  }

  private fetch(method: string, path: string, body: JSONValue, errorMessage: string, wait: number) {
    const init = body === null ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    fetchJson<unknown>(path, { ...init, errorMessage }).then(
      (answer) => this.answer(wait, true, JSON.stringify(answer)),
      (error: unknown) => this.answer(wait, false, failureOf(error)),
    );
  }

  private follow(fact: string, wait: number) {
    this.followed.set(fact, { wait, told: "" });
    this.tell(fact);
    if (fact !== "now") return;
    const minutes = window.setInterval(() => this.tell(fact), MINUTE);
    this.stops.push(() => window.clearInterval(minutes));
  }

  private tell(fact: string) {
    const followed = this.followed.get(fact);
    const value = fact === "now" ? Date.now() : this.page.facts[fact];
    if (!followed || value === undefined || this.closed) return;
    const told = JSON.stringify(value);
    if (told === followed.told) return;
    followed.told = told;
    this.answer(followed.wait, true, told);
  }

  private ask(what: string, value: string) {
    const answer = this.page.asks[what];
    if (!answer) throw new Error(`A screen asked for something this page cannot do: ${what}`);
    return answer(value);
  }

  private call(what: string, value: string, wait: number) {
    Promise.resolve(this.ask(what, value)).then(
      () => this.answer(wait, true, "null"),
      (error: unknown) => this.answer(wait, false, failureOf(error)),
    );
  }

  private after(ms: number, wait: number) {
    const timer = window.setTimeout(() => this.answer(wait, true, "null"), ms);
    this.stops.push(() => window.clearTimeout(timer));
  }
}
