import {
  ClampToEdgeWrapping,
  Color,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NeutralToneMapping,
  NoBlending,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  type Texture,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";

import type { Loadout } from "../loadout";
import { type Reagent, SPELL_IDS, type SpellId } from "../spells";
import { RELIC_ACCENTS, Relics, type RelicSources } from "./relics";
import { CASTER, createSharedUniforms, type Spell, type SpellOutput } from "./shared";
import { createDeafeningBlast, createForgeSpirits, createMeteor, createSunStrike } from "./spells-fire";
import { createAlacrity, createColdSnap, createEmp, createGhostWalk, createIceWall, createTornado } from "./spells-ice-storm";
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
}

const SHOTS: Record<Exclude<SceneId, "ghost-walk" | "emp" | "alacrity">, Shot> = {
  hero: { from: [-1.6, 2.6, 13.6], to: [-0.6, 3.1, 10.4], look: [0.4, 3.9, -12], shift: 0.37 },
  tornado: { from: [-7.5, 2.1, 7], to: [-3.5, 3, 6.4], look: [0, 5.6, -12], shift: 0.22, spell: "tornado" },
  "cold-snap": { from: [6.6, 4.4, 1.4], to: [4, 2.6, -0.8], look: [0, 2.4, -12], shift: -0.24, spell: "cold-snap" },
  "ice-wall": { from: [-8, 2.4, 2.6], to: [-5, 3.2, 3.6], look: [0, 2.6, -11], shift: 0.2, spell: "ice-wall" },
  "forge-spirits": { from: [3.4, 3.6, -0.6], to: [1, 3, -1.2], look: [0, 1.9, -12], shift: -0.31, spell: "forge-spirits" },
  meteor: { from: [-10.5, 2.4, 2.6], to: [-7, 3.4, 4], look: [1, 3.6, -14], shift: 0.2, spell: "meteor" },
  "sun-strike": { from: [3, 8.4, 7], to: [1, 5.4, 6], look: [0, 3.4, -12], shift: -0.24, spell: "sun-strike" },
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

const FULLSCREEN_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

const BRIGHT_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform float uDay;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb;
  float peak = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(min(c * smoothstep(mix(.72, 1.9, uDay), mix(1.35, 3., uDay), peak), vec3(6.)), 1.);
}
`;

const DOWN_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uTexel;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 4.;
  c += texture2D(tMap, vUv + uTexel * vec2(1., 1.)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2(-1., 1.)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2(1., -1.)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2(-1., -1.)).rgb;
  gl_FragColor = vec4(c / 8., 1.);
}
`;

const UP_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform sampler2D tBase;
uniform vec2 uTexel;
void main() {
  vec3 c = texture2D(tMap, vUv + uTexel * vec2(-2., 0.)).rgb + texture2D(tMap, vUv + uTexel * vec2(2., 0.)).rgb;
  c += texture2D(tMap, vUv + uTexel * vec2(0., 2.)).rgb + texture2D(tMap, vUv + uTexel * vec2(0., -2.)).rgb;
  c += (texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb) * 2.;
  c += (texture2D(tMap, vUv + uTexel * vec2(1., -1.)).rgb + texture2D(tMap, vUv + uTexel * vec2(-1., 1.)).rgb) * 2.;
  gl_FragColor = vec4(texture2D(tBase, vUv).rgb + c / 12. * .92, 1.);
}
`;

const COMPOSITE_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform vec2 uCover;
uniform vec4 uShock;
uniform vec3 uTint;
uniform float uFlash;
uniform float uGhost;
uniform float uFade;
uniform float uTime;
uniform float uDay;

float viewZ(vec2 uv) {
  float z = texture2D(tDepth, uv).x * 2. - 1.;
  return 2. * .1 * 260. / (260.1 - z * 259.9);
}
float bayer(vec2 p) {
  vec2 q = mod(floor(p), 4.);
  vec2 h = mod(q, 2.), k = floor(q / 2.);
  float a = mod(h.x * 2. + h.y * 3., 4.);
  float b = mod(k.x * 2. + k.y * 3., 4.);
  return (a * 4. + b + .5) / 16.;
}
vec3 film(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }

void main() {
  vec2 screen = vUv;
  vec2 uv = screen * uCover;
  float aspect = uSize.x / uSize.y;
  vec2 offset = (screen - uShock.xy) * vec2(aspect, 1.);
  float r = length(offset);
  float band = (r - uShock.z) / .11;
  float push = exp(-band * band) * uShock.w;
  vec2 bend = r > .001 ? offset / r / vec2(aspect, 1.) : vec2(0.);
  uv -= bend * push * .055;
  uv.x += uGhost * sin(screen.y * 46. + uTime * 2.4) * .0022;
  vec2 cell = floor(uv * uSize);
  vec2 texel = 1. / uSize;
  vec2 snapped = clamp((cell + .5) * texel, texel * .5, 1. - texel * .5);

  vec3 color;
  float split = push * 2.4 + uFlash * 2.;
  if (split > .3) {
    vec2 spread = bend * texel * floor(split + .5);
    color = vec3(texture2D(tScene, snapped + spread).r, texture2D(tScene, snapped).g, texture2D(tScene, snapped - spread).b);
  } else {
    color = texture2D(tScene, snapped).rgb;
  }

  float here = viewZ(snapped);
  float edge = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 side = i == 0 ? vec2(1., 0.) : i == 1 ? vec2(-1., 0.) : i == 2 ? vec2(0., 1.) : vec2(0., -1.);
    vec2 near = snapped + side * texel;
    float z = viewZ(near);
    float solid = smoothstep(.35, .9, texture2D(tScene, near).a);
    edge = max(edge, solid * step(.35 + z * .03, here - z) * smoothstep(46., 26., z));
  }
  color *= 1. - edge * mix(.72, .62, uDay);

  vec3 bloom = texture2D(tBloom, uv).rgb;
  color += bloom * mix(.30, .22, uDay);
  color = mix(color, vec3(dot(color, vec3(.3, .5, .2))) * vec3(.62, .95, 1.2), uGhost * .55);
  color += uTint * uFlash * 1.6;

  color *= mix(1., .50, uDay);
  color = max(mix(vec3(dot(color, vec3(.3, .5, .2))), color, 1. + uDay * .30), 0.);
  vec2 centered = screen - .5;
  color *= 1. - dot(centered, centered) * mix(.85, .18, uDay);
  float peak = max(max(color.r, color.g), max(color.b, .0001));
  color = mix(film(color), color / peak * film(vec3(peak)).r, .80 - .5 * smoothstep(2.2, 6., peak));
  color = pow(color, vec3(1. / 2.2));
  color = max(color - .035, 0.) * 1.04;
  color = mix(color, color * color * (3. - 2. * color), .55);
  float levels = 30.;
  color = floor(color * levels + bayer(cell)) / levels;
  gl_FragColor = vec4(color * uFade, 1.);
}
`;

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
}

interface Pass {
  readonly material: ShaderMaterial;
  set(name: string, value: Texture | Vector2 | number): void;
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
const MOONLIGHT = new Vector3(0.42, 0.62, -0.66).normalize();
const SUNLIGHT = new Vector3(0.5, 0.74, 0.3).normalize();
const BROWSE_SECONDS = 5.5;
const BLAST_NAME_GONE = 0.2;
const BLAST_CAPTION_AT = 0.42;
const GATHER_SECONDS = 1.6;
const ABOVE_WIZARD = new Vector3(CASTER.x, CASTER.y + 2.7, CASTER.z);

function damp(from: number, to: number, rate: number, delta: number) {
  return from + (to - from) * (1 - Math.exp(-rate * delta));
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
  private readonly sceneTarget: WebGLRenderTarget;
  private readonly downTargets: WebGLRenderTarget[] = [];
  private readonly upTargets: WebGLRenderTarget[] = [];
  private readonly screen = new Mesh(new PlaneGeometry(2, 2));
  private readonly screenCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly bright: Pass;
  private readonly down: Pass;
  private readonly up: Pass;
  private readonly composite: ShaderMaterial;
  private readonly output = createOutput();
  private readonly scratch = createOutput();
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
  private last = 0;
  private frame = 0;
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

    this.sceneTarget = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      depthTexture: new DepthTexture(1, 1, UnsignedIntType),
    });
    const smooth = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false } as const;
    for (let i = 0; i < 5; i++) {
      this.downTargets.push(new WebGLRenderTarget(1, 1, smooth));
      if (i < 4) this.upTargets.push(new WebGLRenderTarget(1, 1, smooth));
    }
    for (const target of [...this.downTargets, ...this.upTargets]) {
      target.texture.wrapS = ClampToEdgeWrapping;
      target.texture.wrapT = ClampToEdgeWrapping;
    }

    this.bright = this.createPass(BRIGHT_FRAGMENT);
    this.down = this.createPass(DOWN_FRAGMENT);
    this.up = this.createPass(UP_FRAGMENT);
    this.composite = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        tBloom: { value: this.upTargets[0]?.texture ?? null },
        tDepth: { value: this.sceneTarget.depthTexture },
        uSize: { value: new Vector2() },
        uCover: { value: new Vector2(1, 1) },
        uShock: { value: new Float32Array(4) },
        uTint: { value: new Color() },
        uFlash: { value: 0 },
        uGhost: { value: 0 },
        uFade: { value: 0 },
        uTime: this.shared.uTime,
        uDay: this.shared.uDay,
      },
    });
    this.screen.frustumCulled = false;

    this.placeCamera(this.shot(), 0);
    this.camera.position.copy(this.goalPosition);
    this.look.copy(this.goalLook);
    window.addEventListener("pointermove", this.onPointerMove, { passive: true });
    this.resize();
  }

  setScene(id: SceneId, progress: number) {
    this.progress = progress;
    if (id === this.sceneId) return;
    this.sceneId = id;
    this.manualUntil = 0;
    this.gatherUntil = 0;
    this.closeRack();
    const spell = this.shot().spell;
    if (spell) this.begin(spell);
    else this.end();
    if (this.options.reducedMotion) this.renderStill();
  }

  cast(id: SpellId) {
    const spell = this.begin(id);
    this.manualUntil = this.time + spell.duration;
    this.gatherUntil = this.time + GATHER_SECONDS;
    this.closeRack();
    this.relics.cast();
    if (this.options.reducedMotion) this.renderStill();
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
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  async warm() {
    await this.relics.warm();
    for (const id of SPELL_IDS) {
      if (this.disposed) return;
      const spell = this.prepare(id);
      this.renderer.setRenderTarget(this.sceneTarget);
      await this.renderer.compileAsync(spell.group, this.camera, this.scene);
    }
  }

  resize() {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    const pixel = Math.max(1, Math.round(Math.max(1.8, height / 330) * ratio * this.pixelScale));
    const lowWidth = Math.ceil((width * ratio) / pixel);
    const lowHeight = Math.ceil((height * ratio) / pixel);
    this.sceneTarget.setSize(lowWidth, lowHeight);
    this.downTargets.forEach((target, i) => target.setSize(Math.max(1, lowWidth >> (i + 1)), Math.max(1, lowHeight >> (i + 1))));
    this.upTargets.forEach((target, i) => target.setSize(Math.max(1, lowWidth >> (i + 1)), Math.max(1, lowHeight >> (i + 1))));
    this.composite.uniforms.uSize!.value.set(lowWidth, lowHeight);
    this.composite.uniforms.uCover!.value.set((width * ratio) / (lowWidth * pixel), (height * ratio) / (lowHeight * pixel));
    this.camera.aspect = lowWidth / lowHeight;
    this.camera.fov = this.camera.aspect < 0.8 ? 56 : 40;
    this.shared.uPixels.value = lowHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    if (this.options.reducedMotion) this.renderStill();
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.relics.dispose();
    window.removeEventListener("pointermove", this.onPointerMove);
    for (const root of [this.world.group, ...[...this.spells.values()].map((spell) => spell.group)]) {
      root.traverse((object) => {
        if (!("geometry" in object) || !("material" in object)) return;
        const mesh = object as Mesh;
        mesh.geometry.dispose();
        for (const material of [mesh.material].flat()) material.dispose();
      });
    }
    for (const target of [this.sceneTarget, ...this.downTargets, ...this.upTargets]) target.dispose();
    this.sceneTarget.depthTexture?.dispose();
    for (const material of [this.bright.material, this.down.material, this.up.material, this.composite]) material.dispose();
    this.screen.geometry.dispose();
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
    projected.copy(ABOVE_WIZARD).project(camera);
    if (projected.z < 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1) {
      const distance = camera.position.distanceTo(ABOVE_WIZARD);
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
    this.options.onSpell(id);
    return spell;
  }

  private prepare(id: SpellId) {
    const known = this.spells.get(id);
    if (known) return known;
    const spell = SPELL_FACTORIES[id](this.shared);
    spell.group.visible = false;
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
    this.camera.position.copy(this.goalPosition);
    this.look.copy(this.goalLook);
    this.shift = this.shot().shift;
    this.lid = this.sceneId === "hero" ? 1 : 0;
    this.advance(0, true);
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    this.pointer.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
  };

  private readonly tick = (now: number) => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);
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

  private placeCamera(shot: Shot, delta: number) {
    const t = this.progress;
    const narrow = this.camera.aspect < 0.8;
    this.goalPosition.set(
      shot.from[0] + (shot.to[0] - shot.from[0]) * t,
      shot.from[1] + (shot.to[1] - shot.from[1]) * t,
      shot.from[2] + (shot.to[2] - shot.from[2]) * t,
    );
    this.goalLook.set(...shot.look);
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
      if (spell) this.begin(spell);
      else this.end();
    }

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
    shared.uKeyDir.value.lerpVectors(MOONLIGHT, SUNLIGHT, day).normalize();
    this.relics.light(day);

    const follow = still ? 1 : 1 - Math.exp(-16 * delta);
    const drift = still ? 1 : 1 - Math.exp(-3.4 * delta);
    shared.uTime.value = this.time;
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
    this.world.caster.update(this.time, output.cast, this.lid);

    const shot = this.shot();
    this.placeCamera(shot, delta);
    const glide = still ? 1 : 1 - Math.exp(-2.6 * delta);
    this.camera.position.lerp(this.goalPosition, glide);
    this.look.lerp(this.goalLook, glide);
    this.shift += (shot.shift - this.shift) * glide;
    const shake = still ? 0 : output.shake;
    const t = this.time;
    this.camera.position.x += Math.sin(t * 61) * shake * 0.16;
    this.camera.position.y += Math.sin(t * 73 + 1) * shake * 0.16;
    this.camera.lookAt(this.look);
    this.camera.rotateZ(Math.sin(t * 47) * shake * 0.012);
    this.camera.updateProjectionMatrix();
    const narrow = this.camera.aspect < 0.8;
    const elements = this.camera.projectionMatrix.elements;
    elements[8] = narrow ? 0 : -this.shift * 1.25;
    elements[9] = narrow && this.sceneId !== "finale" ? (shot.spell && shot.spell !== "deafening-blast" ? -0.46 : -0.3) : 0;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.updateMatrixWorld();

    const reach = this.reachFor(this.homeShot());
    const settle = still || !this.relics.visible ? 1 : 1 - Math.exp(-5 * delta);
    this.reach.set(this.reach.x + (reach.x - this.reach.x) * settle, this.reach.y + (reach.y - this.reach.y) * settle);
    this.relics.frame(this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight), this.reach, this.wizardAt());
    this.relics.update(this.time, delta, this.sway, still);

    this.fade = still ? 1 : Math.min(1, this.fade + delta / 1.2);
    const uniforms = this.composite.uniforms;
    this.projected.copy(output.shockPos).project(this.camera);
    const shock: Float32Array = uniforms.uShock!.value;
    shock[0] = this.projected.x * 0.5 + 0.5;
    shock[1] = this.projected.y * 0.5 + 0.5;
    shock[2] = output.shockRadius;
    shock[3] = still ? 0 : output.shockPower;
    uniforms.uTint!.value.copy(output.mood);
    uniforms.uFlash!.value = still ? 0 : output.flash;
    uniforms.uGhost!.value = shared.uGhost.value;
    uniforms.uFade!.value = this.fade * this.fade;
    this.render();
  }

  private render() {
    const { renderer } = this;
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    const [first] = this.downTargets;
    if (!first) return;
    this.bright.set("tMap", this.sceneTarget.texture);
    this.draw(this.bright.material, first);
    for (let i = 1; i < this.downTargets.length; i++) {
      const source = this.downTargets[i - 1]!;
      this.down.set("tMap", source.texture);
      this.down.set("uTexel", new Vector2(1 / source.width, 1 / source.height));
      this.draw(this.down.material, this.downTargets[i]!);
    }
    let source = this.downTargets[this.downTargets.length - 1]!;
    for (let i = this.upTargets.length - 1; i >= 0; i--) {
      this.up.set("tMap", source.texture);
      this.up.set("tBase", this.downTargets[i]!.texture);
      this.up.set("uTexel", new Vector2(0.5 / source.width, 0.5 / source.height));
      this.draw(this.up.material, this.upTargets[i]!);
      source = this.upTargets[i]!;
    }
    this.draw(this.composite, null);
    this.relics.render();
  }

  private draw(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.screen.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.screen, this.screenCamera);
  }

  private createPass(fragmentShader: string): Pass {
    const material = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      uniforms: { tMap: { value: null }, tBase: { value: null }, uTexel: { value: new Vector2() }, uDay: this.shared.uDay },
    });
    return {
      material,
      set(name, value) {
        const uniform = material.uniforms[name];
        if (uniform) uniform.value = value;
      },
    };
  }
}
