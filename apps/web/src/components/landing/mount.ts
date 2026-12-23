import { pickSky, readSky, subscribeToSky } from "#/lib/sky";

import { Replay } from "./gl";
import { Module } from "./module";
import { Synth } from "./synth";

const ACTIVE_LINE = 0.55;
const LANDING_SHARE = 0.28;
const FLIP_AFTER = 850;
const SETTLE_AFTER = 1500;
const WARM = { programs: 0, frames: 1 };

function find<T extends Element>(root: Element, selector: string, kind: new () => T) {
  const found = root.querySelector(selector);
  if (!(found instanceof kind)) throw new Error(`The landing page has no ${selector}`);
  return found;
}

function showWords(root: Element) {
  for (const chapter of root.querySelectorAll(".lp-chapter")) {
    chapter.setAttribute("data-live", "true");
    chapter.setAttribute("data-cued", "true");
  }
}

function joltFrames(pixels: number, charged: boolean): Keyframe[] {
  return Array.from({ length: 13 }, (_, i): Keyframe => {
    const left = pixels * (1 - i / 12) ** 2;
    const [x, y] = [Math.round(Math.cos(i * 2.4) * left), Math.round(Math.sin(i * 3.7) * left)];
    const split = Math.round(left / 3);
    const moved: Keyframe = { transform: `translate(${x}px, ${y}px)`, easing: "steps(1)" };
    if (charged) moved.textShadow = `${split}px 0 rgb(255 60 120 / 0.7), ${-split}px 0 rgb(60 220 255 / 0.7)`;
    return moved;
  });
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

class Landing {
  private readonly sections: Element[];
  private readonly spells: Element[];
  private readonly canvas: HTMLCanvasElement;
  private readonly frame: Element;
  private replay: Replay | null = null;
  private synth: Synth | null = null;
  private request = 0;
  private measuring = 0;
  private demo = 0;
  private turning: number[] = [];
  private sky = readSky();
  private lost = false;
  private broken = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly module: Module,
    private readonly reduced: boolean,
    private readonly signal: AbortSignal,
  ) {
    this.sections = [...root.querySelectorAll("[data-scene]")];
    this.spells = [...root.querySelectorAll("[data-spell]")];
    this.canvas = find(root, ".lp-stage canvas", HTMLCanvasElement);
    this.frame = this.canvas.parentElement ?? this.canvas;
    signal.addEventListener("abort", () => this.close());
  }

  listen() {
    const { root, signal } = this;
    const measure = () => {
      this.measuring ||= requestAnimationFrame(() => {
        this.measuring = 0;
        this.scroll();
      });
    };
    window.addEventListener("scroll", measure, { passive: true, signal });
    window.addEventListener("resize", measure, { signal });
    window.addEventListener("keydown", (event) => this.key(event), { signal });
    window.addEventListener("pointermove", (event) => this.point("kael_point", event, Number(event.pointerType === "mouse")), { passive: true, signal });
    document.documentElement.addEventListener("pointerleave", () => this.send("kael_leave"), { signal });
    window.addEventListener("click", (event) => this.tap(event), { signal });
    root.addEventListener("click", (event) => this.click(event), { signal });
    root.addEventListener("animationend", (event) => event.animationName === "lp-slam" && this.send("kael_land"), { signal });
    signal.addEventListener("abort", subscribeToSky(() => this.turn(readSky() === "day")));
    this.scroll();
    this.watchLanding();
  }

  async play() {
    const { canvas, frame, module, signal } = this;
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no WebGL 2");
    const replay = new Replay(gl);
    this.replay = replay;
    const size = () => {
      const { width, height } = frame.getBoundingClientRect();
      return [width, height, window.devicePixelRatio] as const;
    };
    this.send("kael_stage", Number(window.matchMedia("(max-width: 800px)").matches), ...size());
    const observer = new ResizeObserver(() => this.send("kael_resize", ...size()));
    observer.observe(frame);
    signal.addEventListener("abort", () => observer.disconnect());
    const show = () => (document.hidden || this.lost ? this.stop() : this.start());
    document.addEventListener("visibilitychange", show, { signal });
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.lost = true;
      this.replay = null;
      this.stop();
      this.send("kael_fail");
    }, { signal });
    this.scroll();
    while (this.send("kael_build")) await new Promise((resolve) => setTimeout(resolve));
    await replay.compiled();
    if (this.over()) return;
    show();
    this.send("kael_begin");
    while (!this.over()) {
      const step = module.call("kael_warm");
      this.flush();
      if (step === WARM.programs) await replay.compiled();
      else if (step === WARM.frames) await nextFrame().then(nextFrame);
      else return;
    }
  }

  send(name: string, ...values: number[]) {
    if (this.signal.aborted || this.broken) return 0;
    try {
      const answer = this.module.call(name, ...values);
      this.flush();
      return answer;
    } catch (error) {
      this.broken = true;
      showWords(this.root);
      console.error("The landing page stopped working.", error);
      return 0;
    }
  }

  private over() {
    return this.signal.aborted || this.lost || this.broken;
  }

  private flush() {
    const words = this.module.drawing();
    if (words) this.replay?.run(words);
    for (const line of this.module.edits().split("\n")) if (line) this.edit(line);
  }

  private edit(line: string) {
    const [what, where = "", name = "", value = ""] = line.split("\t");
    const targets = where ? [...this.root.querySelectorAll<HTMLElement>(where)] : [];
    switch (what) {
      case "wait":
        window.clearTimeout(this.demo);
        if (value !== "0") this.demo = window.setTimeout(() => this.send("kael_wake", Number(document.hidden)), Number(value));
        return;
      case "hush":
        return this.synth?.hush();
      case "noise":
        return this.synth?.noise(name, value.split(" ").map(Number));
      case "tone":
        return this.synth?.tone(name, value.split(" ").map(Number));
    }
    for (const target of targets) {
      switch (what) {
        case "set":
          target.setAttribute(name, value);
          break;
        case "drop":
          target.removeAttribute(name);
          break;
        case "fill":
          target.innerHTML = value;
          break;
        case "place": {
          const next = target.children[Number(name)];
          if (next) next.insertAdjacentHTML("beforebegin", value);
          else target.insertAdjacentHTML("beforeend", value);
          break;
        }
        case "cut":
          target.remove();
          break;
        case "renew":
          target.replaceWith(target.cloneNode(true));
          break;
        case "press":
          target.animate([{ transform: "translateY(3px)" }, { transform: "translateY(3px)" }, { transform: "none" }], { duration: 180, easing: "steps(3)" });
          break;
        case "jolt": {
          const [pixels = 0, duration = 0] = value.split(" ").map(Number);
          target.animate(joltFrames(pixels, name === "charged"), { duration, composite: "add" });
          break;
        }
      }
    }
  }

  private scroll() {
    const line = window.innerHeight * ACTIVE_LINE;
    let at = 0;
    let progress = 0;
    for (const [i, section] of this.sections.entries()) {
      const { top, height } = section.getBoundingClientRect();
      if (top > line) break;
      at = i;
      progress = Math.min(1, Math.max(0, (line - top) / height));
    }
    this.send("kael_scroll", at, progress);
  }

  private key(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.key.length !== 1) return;
    this.send("kael_key", event.key.toUpperCase().charCodeAt(0));
  }

  private click({ target }: MouseEvent) {
    const button = target instanceof Element ? target.closest("button") : null;
    if (!button) return;
    const spell = this.spells.indexOf(button);
    if (button.dataset.key) this.send("kael_key", button.dataset.key.charCodeAt(0));
    else if (spell >= 0) this.send("kael_choose", spell);
    else if (button.matches(".lp-sky")) pickSky(readSky() === "day" ? "night" : "day");
    else if (button.matches(".lp-sound")) {
      this.synth ??= new Synth();
      this.send("kael_sound");
    }
  }

  private tap(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest("a, button")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    this.point("kael_tap", event);
  }

  private point(name: string, { clientX, clientY }: MouseEvent, ...rest: number[]) {
    this.send(name, (clientX / window.innerWidth) * 2 - 1, (clientY / window.innerHeight) * 2 - 1, ...rest);
  }

  private start() {
    if (this.request || !this.send("kael_start", performance.now())) return;
    const tick = (now: number) => {
      this.request = 0;
      this.send("kael_tick", now);
      if (!this.broken) this.request = requestAnimationFrame(tick);
    };
    this.request = requestAnimationFrame(tick);
  }

  private stop() {
    cancelAnimationFrame(this.request);
    this.request = 0;
    this.send("kael_stop");
  }

  private turn(day: boolean) {
    const page = document.documentElement;
    this.settleSky();
    this.sky = day ? "day" : "night";
    const settle = () => {
      page.dataset.sky = this.sky;
    };
    this.send("kael_turn", Number(day));
    if (this.reduced || !this.replay) return settle();
    page.dataset.turning = "";
    this.turning = [
      window.setTimeout(settle, FLIP_AFTER),
      window.setTimeout(() => delete page.dataset.turning, SETTLE_AFTER),
    ];
  }

  private settleSky() {
    for (const timer of this.turning) window.clearTimeout(timer);
    this.turning = [];
    const page = document.documentElement;
    page.dataset.sky = this.sky;
    delete page.dataset.turning;
  }

  private watchLanding() {
    if (this.reduced) return;
    const target = find(this.root, ".lp-landing", HTMLElement);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= LANDING_SHARE) {
          if (target.dataset.fall === "waiting") target.dataset.fall = "falling";
        } else if (!entry.isIntersecting && entry.boundingClientRect.top > 0) target.dataset.fall = "waiting";
      },
      { threshold: [0, LANDING_SHARE] },
    );
    observer.observe(target);
    this.signal.addEventListener("abort", () => observer.disconnect());
  }

  private close() {
    cancelAnimationFrame(this.request);
    cancelAnimationFrame(this.measuring);
    window.clearTimeout(this.demo);
    this.settleSky();
    this.synth?.close();
    this.replay?.dispose();
  }
}

export async function mountLanding(root: HTMLElement, signal: AbortSignal) {
  const day = readSky() === "day";
  document.documentElement.dataset.sky = day ? "day" : "night";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let landing: Landing | null = null;
  try {
    const module = await Module.open(reduced, day, signal);
    if (signal.aborted) return;
    landing = new Landing(root, module, reduced, signal);
    landing.listen();
    await landing.play();
  } catch (error) {
    if (signal.aborted) return;
    if (landing) landing.send("kael_fail");
    else showWords(root);
    console.warn("The landing scene could not start.", error);
  }
}
