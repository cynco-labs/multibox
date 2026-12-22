import { Color, type Mesh, NeutralToneMapping, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from "three";

import { BLAST } from "../beats";
import type { Loadout } from "../loadout";
import { type Reagent, SPELL_IDS, type SpellId } from "../spells";
import { Post } from "./post";
import { RELIC_ACCENTS, Relics, type RelicSources } from "./relics";
import { castShadows, CASTER, clamp01, createSharedUniforms, OVERHEAD, type Spell, type SpellOutput } from "./shared";
import { Shadows } from "./shadows";
import { createDeafeningBlast } from "./spell-blast";
import { createIceWall } from "./spell-ice-wall";
import { createMeteor } from "./spell-meteor";
import { createSunStrike } from "./spell-sun-strike";
import { createTornado } from "./spell-tornado";
import { createForgeSpirits } from "./spells-fire";
import { createAlacrity, createColdSnap, createEmp, createGhostWalk } from "./spells-ice-storm";
import { createWorld } from "./world";

const SPELL_FACTORIES: Record<SpellId, (shared: ReturnType<typeof createSharedUniforms>) => Spell> = {
  tornado: createTornado,
  "cold-snap": createColdSnap,
  "ice-wall": createIceWall,
  "forge-spirits": createForgeSpirits,
  meteor: createMeteor,
  "sun-strike": createSunStrike,
  "deafening-blast": createDeafeningBlast,
  "ghost-walk": createGhostWalk,
  emp: createEmp,
  alacrity: createAlacrity,
};

export type SceneId = "hero" | SpellId | "codex" | "reagents" | "finale";

interface Shot {
  readonly from: readonly [number, number, number];
  readonly to: readonly [number, number, number];
  readonly look: readonly [number, number, number];
  readonly shift: number;
  readonly spell?: SpellId;
  readonly seesArena?: false;
  readonly narrow?: { readonly retreat: number; readonly lookUp: number };
}

const SHOTS: Record<Exclude<SceneId, "ghost-walk" | "emp" | "alacrity">, Shot> = {
  hero: { from: [-1.6, 2.6, 13.6], to: [-0.6, 3.1, 10.4], look: [0.4, 3.9, -12], shift: 0.37 },
  tornado: { from: [-7.5, 3, 7], to: [-3.5, 4.4, 6.4], look: [0, 4.3, -12], shift: 0.22, spell: "tornado", narrow: { retreat: 1.86, lookUp: 3.1 } },
  "cold-snap": { from: [6.6, 4.4, 1.4], to: [4, 2.6, -0.8], look: [0, 2.4, -12], shift: -0.24, spell: "cold-snap" },
  "ice-wall": { from: [-6, 2.2, 10.4], to: [-4, 3, 9.4], look: [0, 3, -11], shift: 0.17, spell: "ice-wall" },
  "forge-spirits": { from: [3.4, 3.6, -0.6], to: [1, 3, -1.2], look: [0, 1.9, -12], shift: -0.31, spell: "forge-spirits" },
  meteor: { from: [-10.5, 2.4, 2.6], to: [-7, 3.4, 4], look: [1, 3.6, -14], shift: 0.2, spell: "meteor" },
  "sun-strike": { from: [5.6, 2.2, 0.6], to: [3, 1.7, -0.6], look: [0, 3.9, -12], shift: -0.24, spell: "sun-strike", narrow: { retreat: 1.45, lookUp: 1.5 } },
  "deafening-blast": {
    from: [-2.4, 1.7, -8.6],
    to: [0.6, 2, -7],
    look: [0, 2.4, 2],
    shift: 0,
    spell: "deafening-blast",
    seesArena: false,
  },
  codex: { from: [-1.2, 3, 12.4], to: [-0.4, 3.4, 11.6], look: [0, 3.8, -12], shift: 0.37 },
  reagents: { from: [-2.2, 2.4, -3.2], to: [2.6, 3, -4], look: [0, 2.5, 2], shift: 0, seesArena: false },
  finale: { from: [0, 3, 14], to: [0, 4.2, 13], look: [0, 6.6, -12], shift: 0 },
};

const ARENA_SHOT: Shot = { from: [-1.6, 3.1, 9], to: [-1.6, 3.1, 9], look: [0, 3.8, -12], shift: 0 };

function createOutput(): SpellOutput {
  return {
    lightPos: new Vector3(0, 4, -12),
    lightColor: new Color(),
    lightPower: 0,
    mood: new Color(),
    frost: 0,
    rift: 0,
    wind: 0,
    blast: -100,
    ghost: 0,
    cast: 0,
    shake: 0,
    flash: 0,
    shockPos: new Vector3(),
    shockRadius: 0,
    shockPower: 0,
    quakeRadius: 0,
    quakePower: 0,
    thrust: 0,
    brace: 0,
    impact: 0,
    dim: 0,
    push: 0,
    zoom: 0,
    roll: 0,
    pace: 1,
  };
}

function resetOutput(out: SpellOutput) {
  out.lightPos.set(0, 5, -12);
  out.lightColor.set("#7a63e8");
  out.lightPower = 1.4;
  out.mood.set("#4b3aa6");
  out.frost = 0;
  out.rift = 0;
  out.wind = 0.15;
  out.blast = -100;
  out.ghost = 0;
  out.cast = 0;
  out.shake = 0;
  out.flash = 0;
  out.shockRadius = 0;
  out.shockPower = 0;
  out.quakeRadius = 0;
  out.quakePower = 0;
  out.thrust = 0;
  out.brace = 0;
  out.impact = 0;
  out.dim = 0;
  out.push = 0;
  out.zoom = 0;
  out.roll = 0;
  out.pace = 1;
}

interface ActiveSpell {
  readonly id: SpellId;
  readonly spell: Spell;
  age: number;
  power: number;
  leaving: boolean;
}

export interface StageOptions {
  readonly reducedMotion: boolean;
  readonly day: boolean;
  readonly relics: RelicSources;
  readonly onSpell: (spell: SpellId | null) => void;
  readonly onRelics: (reagent: Reagent | null) => void;
}

const FADE_OUT_SECONDS = 0.55;
const TURN_SECONDS = 2.4;
const MOONLIGHT = new Vector3(0.44, 0.5, -0.6).normalize();
const SUNLIGHT = new Vector3(0.6, 0.5, -0.4).normalize();
const REVEAL_SECONDS = 1.7;
const TOUCH_REACH = 34;
const RIPPLE_SPEED = 13;
const HEAD_HEIGHT = 1.5;
const WIDE_LAYOUT = 800;
const BROWSE_SECONDS = 5.5;
const BLAST_NAME_GONE = 0.2;
const BLAST_CAPTION_AT = 0.42;
const GATHER_SECONDS = 1.6;
const THUD_SECONDS = 2.5;

function damp(from: number, to: number, rate: number, delta: number) {
  return from + (to - from) * (1 - Math.exp(-rate * delta));
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

export class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 0.1, 260);
  private readonly shared = createSharedUniforms();
  private readonly world: ReturnType<typeof createWorld>;
  private readonly relics: Relics;
  private gesture = 0;
  private readonly reach = new Vector2();
  private gatherUntil = 0;
  private day: boolean;
  private turned: number;
  private readonly spells = new Map<SpellId, Spell>();
  private readonly post: Post;
  private readonly shadows = new Shadows(this.shared);
  private readonly ray = new Vector3();
  private readonly ground = new Vector3();
  private readonly gaze = new Vector2();
  private readonly ripple = { age: 10, x: 0, z: 0 };
  private hovering = false;
  private readonly output = createOutput();
  private readonly scratch = createOutput();
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private readonly goalPosition = new Vector3();
  private readonly goalLook = new Vector3();
  private readonly projected = new Vector3();
  private readonly pointer = new Vector2();
  private readonly sway = new Vector2();
  private active: ActiveSpell[] = [];
  private sceneId: SceneId = "hero";
  private progress = 0;
  private shift = 0.2;
  private lid = 1;
  private fade = 0;
  private time = 20;
  private worldTime = 20;
  private thud = THUD_SECONDS;
  private last = 0;
  private request = 0;
  private readonly frame = { width: 1, height: 1, ratio: 1, pixel: 1 };
  private running = false;
  private disposed = false;
  private manualUntil = 0;
  private slowFrames = 0;
  private pixelScale = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: StageOptions,
  ) {
    this.day = options.day;
    this.turned = options.day ? 1 : 0;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.autoClear = false;
    this.renderer.toneMapping = NeutralToneMapping;
    this.relics = new Relics(this.renderer, options.relics);
    const small = window.matchMedia("(max-width: 800px)").matches;
    this.world = createWorld(this.shared, small ? 9000 : 22000);
    this.scene.add(this.world.group);

    this.post = new Post(this.renderer, this.shared);

    this.placeCamera(this.shot(), 0);
    this.eye.copy(this.goalPosition);
    this.look.copy(this.goalLook);
    window.addEventListener("pointermove", this.onPointerMove, { passive: true });
    window.addEventListener("click", this.onClick);
    document.documentElement.addEventListener("pointerleave", this.onPointerLeave);
    this.resize();
  }

  setScene(id: SceneId, progress: number) {
    this.progress = progress;
    if (id === this.sceneId) return;
    this.sceneId = id;
    this.manualUntil = 0;
    this.gatherUntil = 0;
    this.closeRack();
    this.relics.rest();
    const spell = this.shot().spell;
    if (spell) this.begin(spell);
    else this.end();
    if (this.options.reducedMotion) this.renderStill();
  }

  cast(id: SpellId) {
    const spell = this.begin(id);
    this.manualUntil = this.time + spell.duration;
    this.closeRack();
    if (id !== "deafening-blast") {
      this.gatherUntil = this.time + GATHER_SECONDS;
      this.relics.cast();
    }
    if (this.options.reducedMotion) this.renderStill();
    return spell.duration;
  }

  land() {
    if (!this.options.reducedMotion) this.thud = 0;
  }

  turn(day: boolean) {
    this.day = day;
    if (this.options.reducedMotion) this.renderStill();
  }

  equip(loadout: Loadout) {
    this.relics.equip(loadout);
    if (this.options.reducedMotion) this.renderStill();
  }

  browse(loadout: Loadout) {
    this.relics.equip(loadout);
    if (this.sceneId === "codex" && this.camera.aspect < 0.8) return;
    if (this.current()) this.end();
    this.manualUntil = this.time + BROWSE_SECONDS;
    this.gatherUntil = 0;
    this.options.onRelics(this.relics.browse());
    this.gesture = 1;
    if (this.options.reducedMotion) this.renderStill();
  }

  start() {
    if (this.running) return;
    if (this.options.reducedMotion) {
      this.renderStill();
      return;
    }
    this.running = true;
    this.last = performance.now();
    this.request = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.request);
  }

  async build() {
    this.renderer.setRenderTarget(this.post.target);
    await this.renderer.compileAsync(this.scene, this.camera);
    if (!this.disposed) await this.post.warm();
    if (!this.disposed) await this.relics.warm();
  }

  async warm() {
    for (const id of SPELL_IDS) {
      if (this.disposed) return;
      const spell = this.prepare(id);
      this.renderer.setRenderTarget(this.post.target);
      await this.renderer.compileAsync(spell.group, this.camera, this.scene);
      if (this.disposed) return;
      if (!this.active.some((entry) => entry.id === id)) await this.rehearse(spell);
    }
  }

  private async rehearse({ group }: Spell) {
    const looks = new Map<string, Mesh>();
    group.traverse((object) => {
      if (!("material" in object)) return;
      const mesh = object as Mesh;
      for (const { uuid } of [mesh.material].flat()) if (!looks.has(uuid)) looks.set(uuid, mesh);
    });
    for (const mesh of looks.values()) {
      if (this.disposed) return;
      const { visible, frustumCulled } = mesh;
      mesh.visible = true;
      mesh.frustumCulled = false;
      this.shadows.render(this.renderer, mesh);
      this.renderer.setRenderTarget(this.post.target);
      this.renderer.render(mesh, this.camera);
      mesh.visible = visible;
      mesh.frustumCulled = frustumCulled;
      await nextFrame();
      await nextFrame();
    }
  }

  resize() {
    const { frame } = this;
    const { width, height } = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    frame.ratio = Math.min(window.devicePixelRatio || 1, 2);
    frame.width = Math.max(1, Math.floor(width * frame.ratio));
    frame.height = Math.max(1, Math.floor(height * frame.ratio));
    frame.pixel = Math.max(1, Math.round(Math.max(1.8, height / 330) * frame.ratio * this.pixelScale));
    this.post.mistReach.value = Math.min(1.6, Math.max(1, 1440 / width));
    const low = this.post.resize(frame.width, frame.height, frame.pixel);
    this.camera.aspect = low.width / low.height;
    this.camera.fov = this.camera.aspect < 0.8 ? 56 : 40;
    this.shared.uPixels.value = low.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.renderer.setSize(frame.width, frame.height, false);
    if (this.options.reducedMotion) this.renderStill();
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.relics.dispose();
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("click", this.onClick);
    document.documentElement.removeEventListener("pointerleave", this.onPointerLeave);
    for (const root of [this.world.group, ...[...this.spells.values()].map((spell) => spell.group)]) {
      root.traverse((object) => {
        if (!("geometry" in object) || !("material" in object)) return;
        const mesh = object as Mesh;
        mesh.geometry.dispose();
        for (const material of [mesh.material].flat()) material.dispose();
      });
    }
    this.post.dispose();
    this.shadows.dispose();
    this.renderer.dispose();
  }

  renderAt(id: SceneId, spell: SpellId | null, age: number) {
    this.stop();
    this.sceneId = id;
    this.active = [];
    for (const { group } of this.spells.values()) group.visible = false;
    if (spell) this.begin(spell).group.visible = true;
    this.settle(age);
  }

  private reachFor(shot: Shot) {
    const centred = shot.spell || shot.seesArena === false ? 0.1 : -0.34;
    if (this.camera.aspect < 0.8) {
      if (this.sceneId === "hero") return { x: 0, y: 0.06 };
      return { x: 0, y: shot.shift ? 0.36 : centred };
    }
    if (!shot.shift) return { x: 0, y: centred };
    return { x: Math.sign(shot.shift) * 0.53, y: shot.spell ? 0.16 : 0.29 };
  }

  private homeShot(): Shot {
    const id = this.sceneId;
    return id === "ghost-walk" || id === "emp" || id === "alacrity" ? ARENA_SHOT : SHOTS[id];
  }

  private shot(): Shot {
    const shot = this.homeShot();
    if (shot.seesArena === false && this.manualUntil > this.time && this.current()?.id !== "deafening-blast") return ARENA_SHOT;
    return shot;
  }

  private closeRack() {
    this.relics.close();
    this.options.onRelics(null);
  }

  private wizardAt() {
    const { sceneId, camera, projected } = this;
    const narrow = camera.aspect < 0.8;
    const gathering = this.time < this.gatherUntil && !this.options.reducedMotion;
    const blast = sceneId === "deafening-blast";
    const home = sceneId === "hero" || sceneId === "finale" || (!narrow && (sceneId === "codex" || (blast && this.progress > BLAST_NAME_GONE && this.progress < BLAST_CAPTION_AT)));
    if (!home && !gathering) return null;
    if (narrow && sceneId === "hero") return { x: 0, y: 0.13, scale: 1 };
    projected.copy(OVERHEAD).project(camera);
    if (projected.z < 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1) {
      const distance = camera.position.distanceTo(OVERHEAD);
      return { x: projected.x, y: projected.y, scale: Math.min(blast ? 0.9 : 1.25, Math.max(0.75, 10.5 / distance)) };
    }
    return gathering ? { x: this.reach.x, y: this.reach.y, scale: 1.3 } : null;
  }

  private current() {
    return this.active.find((entry) => !entry.leaving);
  }

  private begin(id: SpellId) {
    const spell = this.prepare(id);
    this.release();
    this.active = this.active.filter((entry) => entry.id !== id);
    this.active.push({ id, spell, age: 0, power: 1, leaving: false });
    spell.group.visible = true;
    if (id === "deafening-blast") {
      this.gatherUntil = this.time + BLAST.gathered;
      this.relics.merge();
    }
    this.options.onSpell(id);
    return spell;
  }

  private prepare(id: SpellId) {
    const known = this.spells.get(id);
    if (known) return known;
    const spell = SPELL_FACTORIES[id](this.shared);
    spell.group.visible = false;
    castShadows(spell.group);
    this.spells.set(id, spell);
    this.scene.add(spell.group);
    return spell;
  }

  private end() {
    this.release();
    this.options.onSpell(null);
  }

  private release() {
    for (const entry of this.active) entry.leaving = true;
  }

  private renderStill() {
    const current = this.current();
    this.settle(current ? current.spell.stillAge : 0);
  }

  private settle(age: number) {
    this.active = this.active.filter((entry) => {
      if (entry.leaving) entry.spell.group.visible = false;
      else entry.age = age;
      return !entry.leaving;
    });
    this.fade = 1;
    this.placeCamera(this.shot(), 0);
    this.eye.copy(this.goalPosition);
    this.look.copy(this.goalLook);
    this.shift = this.shot().shift;
    this.lid = this.sceneId === "hero" ? 1 : 0;
    this.advance(0, true);
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    this.pointer.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
    this.hovering = event.pointerType === "mouse";
  };

  private readonly onPointerLeave = () => {
    this.hovering = false;
  };

  private readonly onClick = (event: MouseEvent) => {
    if (this.options.reducedMotion || !(event.target instanceof Element) || event.target.closest("a, button")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    this.pointer.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
    this.aim();
    if (!this.findGround()) return;
    this.ripple.age = 0;
    this.ripple.x = this.ground.x;
    this.ripple.z = this.ground.z;
  };

  private aim() {
    this.ray.set(this.pointer.x, -this.pointer.y, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
  }

  private findGround() {
    if (this.ray.y > -0.02) return false;
    const reach = (0.3 - this.camera.position.y) / this.ray.y;
    this.ground.copy(this.camera.position).addScaledVector(this.ray, reach);
    return reach < TOUCH_REACH;
  }

  private feelPointer(delta: number, still: boolean) {
    const { shared, ground, gaze, ripple } = this;
    const touch = shared.uTouch.value;
    const move = shared.uTouchMove.value;
    const hovering = this.hovering && !still;
    this.aim();
    const touching = hovering && this.findGround();
    if (touching) {
      if (touch.z < 0.02) touch.set(ground.x, ground.z, touch.z);
      const x = damp(touch.x, ground.x, 14, delta);
      const z = damp(touch.y, ground.z, 14, delta);
      const pace = delta > 0 ? 0.09 / delta : 0;
      const push = Math.min(1, 1.6 / Math.max(1.6, Math.hypot(x - touch.x, z - touch.y) * pace));
      move.set(damp(move.x, (x - touch.x) * pace * push, 9, delta), damp(move.y, (z - touch.y) * pace * push, 9, delta));
      touch.set(x, z, touch.z);
    } else {
      move.multiplyScalar(Math.exp(-6 * delta));
    }
    touch.z = still ? 0 : damp(touch.z, touching ? 1 : 0, 6, delta);

    ripple.age += delta;
    const { shockPos, quakeRadius, quakePower } = this.output;
    const ringing = Math.exp(-ripple.age * 1.9) * clamp01(3 - ripple.age);
    if (still) shared.uRipple.value.set(0, 0, 0, 0);
    else if (quakePower > ringing) shared.uRipple.value.set(shockPos.x, shockPos.z, quakeRadius, quakePower);
    else shared.uRipple.value.set(ripple.x, ripple.z, ripple.age * RIPPLE_SPEED, ringing);

    const facing = this.camera.position.z < CASTER.z;
    const target = this.projected.copy(this.camera.position).addScaledVector(this.ray, facing ? 2.6 : 26).sub(CASTER);
    target.y -= HEAD_HEIGHT;
    const yaw = hovering ? Math.max(-0.7, Math.min(0.7, Math.atan2(-target.x, -target.z))) : 0;
    const pitch = hovering ? Math.max(-0.28, Math.min(0.32, Math.atan2(target.y, Math.hypot(target.x, target.z)))) : 0;
    gaze.set(still ? 0 : damp(gaze.x, yaw, 5, delta), still ? 0 : damp(gaze.y, pitch, 5, delta));
  }

  private lightSource(day: number) {
    const { projected, camera } = this;
    projected.set(0.225, day > 0.5 ? 0.295 - (1 - day) * 0.8 : 0.285 - day * 0.8, -1).normalize();
    const height = projected.y;
    projected.multiplyScalar(200).add(camera.position).project(camera);
    if (projected.z > 1 || height < 0) return 0;
    this.post.source.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
    const outside = Math.max(Math.abs(projected.x), Math.abs(projected.y));
    return clamp01((1.6 - outside) / 0.5) * (day > 0.5 ? 0.62 : 0.5) * (1 - this.shared.uStorm.value * 0.45);
  }

  private readonly tick = (now: number) => {
    if (!this.running) return;
    this.request = requestAnimationFrame(this.tick);
    const elapsed = (now - this.last) / 1000;
    this.last = now;
    this.watchFrameRate(elapsed);
    this.advance(Math.min(elapsed, 0.05), false);
  };

  private watchFrameRate(elapsed: number) {
    if (elapsed > 0.25 || this.pixelScale > 1.5) return;
    this.slowFrames = elapsed > 0.026 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames < 90) return;
    this.slowFrames = 0;
    this.pixelScale += 0.35;
    this.resize();
  }

  private shudder(delta: number) {
    if (this.thud >= THUD_SECONDS) return;
    this.thud += delta;
    const { output, thud } = this;
    const power = 1.3 * Math.exp(-thud * 1.7);
    if (output.quakePower > power) return;
    output.shockPos.set(0, 0.4, -3);
    output.shockPower = 0;
    output.quakeRadius = 24 * (1 - Math.exp(-thud * 1.8));
    output.quakePower = power;
    output.shake = Math.max(output.shake, 0.6 * Math.exp(-thud * 5));
    output.push -= 0.45 * Math.exp(-thud * 4);
    output.brace = Math.max(output.brace, Math.exp(-thud * 6));
    output.wind = Math.max(output.wind, 1.2 * Math.exp(-thud * 2));
  }

  private placeCamera(shot: Shot, delta: number) {
    const t = this.progress;
    const narrow = this.camera.aspect < 0.8;
    this.goalPosition.set(
      shot.from[0] + (shot.to[0] - shot.from[0]) * t,
      shot.from[1] + (shot.to[1] - shot.from[1]) * t,
      shot.from[2] + (shot.to[2] - shot.from[2]) * t,
    );
    this.goalLook.set(...shot.look);
    if (narrow && shot.narrow) {
      this.goalPosition.sub(this.goalLook).multiplyScalar(shot.narrow.retreat).add(this.goalLook);
      this.goalLook.y += shot.narrow.lookUp;
    }
    this.sway.x = damp(this.sway.x, this.pointer.x, 3, delta);
    this.sway.y = damp(this.sway.y, this.pointer.y, 3, delta);
    if (!narrow) {
      this.goalPosition.x += this.sway.x * 0.7;
      this.goalPosition.y = Math.max(0.9, this.goalPosition.y - this.sway.y * 0.35);
    }
  }

  private advance(delta: number, still: boolean) {
    const { shared, output, scratch } = this;
    this.time += delta;
    if (this.manualUntil && this.time > this.manualUntil) {
      this.manualUntil = 0;
      this.closeRack();
      const spell = this.shot().spell;
      if (!spell) this.end();
      else if (this.current()?.id !== spell) this.begin(spell);
    }

    this.worldTime += delta * output.pace;
    resetOutput(output);
    for (const entry of this.active) {
      entry.age += delta;
      if (entry.leaving) entry.power -= delta / FADE_OUT_SECONDS;
      if (entry.power <= 0) {
        entry.spell.group.visible = false;
        continue;
      }
      if (entry.leaving) {
        resetOutput(scratch);
        entry.spell.update(entry.age, entry.power, scratch);
      } else {
        entry.spell.update(entry.age, entry.power, output);
      }
    }
    this.active = this.active.filter((entry) => entry.power > 0);
    this.shudder(delta);

    this.gesture = Math.max(0, this.gesture - delta * 0.9);
    const relic = this.relics.browsing();
    if (relic) {
      const accent = RELIC_ACCENTS[relic.reagent];
      output.lightPos.set(1.5, 5.4, -6);
      output.lightColor.copy(accent);
      output.lightPower = 1.4 + relic.power * 4.2 + this.gesture * 5;
      output.mood.lerp(accent, 0.34 * relic.power);
      output.cast = Math.sin(Math.min(1, this.gesture * 1.25) * Math.PI) * 0.9;
      output.wind = 0.15 + this.gesture * 0.7;
    }

    const sky = this.day ? 1 : 0;
    this.turned = still ? sky : Math.min(1, Math.max(0, this.turned + ((sky * 2 - 1) * delta) / TURN_SECONDS));
    const day = this.turned * this.turned * (3 - 2 * this.turned);
    const storm = this.current() ? 1 : 0;
    shared.uDay.value = day;
    shared.uStorm.value = still ? storm : damp(shared.uStorm.value, storm, 2.6, delta);
    shared.uKeyDir.value.lerpVectors(MOONLIGHT, SUNLIGHT, day);
    shared.uKeyDir.value.y *= 1 - 2.2 * day * (1 - day);
    shared.uKeyDir.value.normalize();
    this.relics.light(day);

    const follow = still ? 1 : 1 - Math.exp(-16 * delta);
    const drift = still ? 1 : 1 - Math.exp(-3.4 * delta);
    shared.uTime.value = this.worldTime;
    shared.uLightPos.value.lerp(output.lightPos, follow);
    output.lightColor.multiplyScalar(output.lightPower * 0.5);
    shared.uLightColor.value.lerp(output.lightColor, follow);
    shared.uMood.value.lerp(output.mood, drift);
    shared.uGlyph.value.lerp(output.mood, drift);
    shared.uFrost.value += (output.frost - shared.uFrost.value) * (still ? 1 : 1 - Math.exp(-6 * delta));
    shared.uRift.value += (output.rift - shared.uRift.value) * drift;
    shared.uWind.value.w += (output.wind - shared.uWind.value.w) * drift;
    shared.uGhost.value += (output.ghost - shared.uGhost.value) * follow;
    shared.uBlast.value = output.blast;

    const lidOpen = this.sceneId === "hero" && this.progress < 0.35 ? 1 : 0;
    this.lid += (lidOpen - this.lid) * drift;

    const shot = this.shot();
    this.placeCamera(shot, delta);
    const glide = still ? 1 : 1 - Math.exp(-2.6 * delta);
    this.eye.lerp(this.goalPosition, glide);
    this.look.lerp(this.goalLook, glide);
    this.camera.position.subVectors(this.look, this.eye).setLength(still ? 0 : output.push).add(this.eye);
    this.camera.zoom = still ? 1 : 1 + output.zoom;
    this.shift += (shot.shift - this.shift) * glide;
    const shake = still ? 0 : output.shake;
    const t = this.time;
    this.camera.position.x += Math.sin(t * 61) * shake * 0.16;
    this.camera.position.y += Math.sin(t * 73 + 1) * shake * 0.16;
    this.camera.lookAt(this.look);
    this.camera.rotateZ(Math.sin(t * 47) * shake * 0.012 + (still ? 0 : output.roll));
    this.camera.updateProjectionMatrix();
    const narrow = this.camera.aspect < 0.8;
    const elements = this.camera.projectionMatrix.elements;
    elements[8] = narrow ? 0 : -this.shift * 1.25;
    elements[9] = narrow && this.sceneId !== "finale" ? (shot.spell && shot.spell !== "deafening-blast" ? -0.46 : -0.3) : 0;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.updateMatrixWorld();
    this.feelPointer(delta, still);
    this.world.caster.update(this.worldTime, output, this.lid, this.gaze);

    const reach = this.reachFor(this.homeShot());
    const settle = still || !this.relics.visible ? 1 : 1 - Math.exp(-5 * delta);
    this.reach.set(this.reach.x + (reach.x - this.reach.x) * settle, this.reach.y + (reach.y - this.reach.y) * settle);
    this.relics.frame(this.frame.width / this.frame.height, this.reach, this.wizardAt());
    this.relics.update(this.time, delta, this.sway, still);

    this.fade = still ? 1 : Math.min(1, this.fade + delta / REVEAL_SECONDS);
    this.projected.copy(output.shockPos).project(this.camera);
    this.post.shock.set(this.projected.x * 0.5 + 0.5, this.projected.y * 0.5 + 0.5, output.shockRadius, still ? 0 : output.shockPower);
    const mist = this.mistFor(shot, day);
    const { mist: veil } = this.post;
    veil.set(veil.x + ((mist > 0 ? mist : 0) - veil.x) * drift, veil.y + ((mist < 0 ? -mist : 0) - veil.y) * drift);

    this.shadows.render(this.renderer, this.scene);
    this.renderer.setRenderTarget(this.post.target);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.post.render({
      tint: output.mood,
      flash: still ? 0 : output.flash,
      impact: still ? 0 : output.impact,
      dim: still ? 0 : output.dim,
      ghost: shared.uGhost.value,
      fade: 1 - (1 - this.fade) ** 2,
      rays: this.lightSource(day),
    });
    this.relics.render();
  }

  private mistFor(shot: Shot, day: number) {
    if (this.frame.width / this.frame.ratio <= WIDE_LAYOUT) return 0;
    if (this.sceneId === "hero") return day * 0.72;
    if (this.sceneId === "codex") return 0.9;
    return Math.sign(shot.shift);
  }
}
