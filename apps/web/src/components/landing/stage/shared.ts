import {
  AddEquation,
  type Blending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  type Group,
  type IUniform,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  type Side,
  SrcAlphaFactor,
  Vector3,
  Vector4,
  ZeroFactor,
} from "three";

export const FOCUS = new Vector3(0, 0, -12);
export const CASTER = new Vector3(0, 0.55, 2);
export const DAIS_TOP = 0.34;

export const VIOLET = new Color("#a78bfa");
export const CYAN = new Color("#22d3ee");
export const AMBER = new Color("#f5b544");
export const BONE = new Color("#e8e6ef");

export function createSharedUniforms() {
  return {
    uTime: { value: 0 },
    uPixels: { value: 400 },
    uLightPos: { value: new Vector3(0, 4, -12) },
    uLightColor: { value: new Color(0, 0, 0) },
    uKeyDir: { value: new Vector3(0.42, 0.62, -0.66).normalize() },
    uDay: { value: 0 },
    uStorm: { value: 0 },
    uMood: { value: new Color("#4b3a9a") },
    uGlyph: { value: new Color("#6a4fd0") },
    uFrost: { value: 0 },
    uRift: { value: 0 },
    uWind: { value: new Vector4(0, 0, -12, 0) },
    uBlast: { value: -100 },
    uGhost: { value: 0 },
  };
}

export type SharedUniforms = ReturnType<typeof createSharedUniforms>;

export type Uniforms = Record<string, IUniform>;

export interface SpellOutput {
  lightPos: Vector3;
  lightColor: Color;
  lightPower: number;
  mood: Color;
  frost: number;
  rift: number;
  wind: number;
  blast: number;
  ghost: number;
  cast: number;
  shake: number;
  flash: number;
  shockPos: Vector3;
  shockRadius: number;
  shockPower: number;
}

export interface Spell {
  readonly group: Group;
  readonly duration: number;
  readonly stillAge: number;
  update(age: number, power: number, out: SpellOutput): void;
}

const COMMON = `
uniform float uTime;
uniform float uPixels;
uniform vec3 uLightPos;
uniform vec3 uLightColor;
uniform vec3 uKeyDir;
uniform float uDay;
uniform float uStorm;
uniform vec3 uMood;
uniform vec3 uGlyph;
uniform float uFrost;
uniform float uRift;
uniform vec4 uWind;
uniform float uBlast;
uniform float uGhost;

float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash31(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < 4; i++) { v += a * noise2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; }
  return v;
}
float fbm3(vec3 p) { return noise3(p) * .55 + noise3(p * 2.1 + 7.) * .3 + noise3(p * 4.3 + 3.) * .15; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 shade(vec3 albedo, vec3 n, vec3 p) {
  float key = floor(max(dot(n, uKeyDir), 0.) * 5. + .5) / 5.;
  vec3 ambient = mix(vec3(.045, .032, .095), vec3(.085, .080, .21), n.y * .5 + .5);
  vec3 toLight = uLightPos - p;
  float lambert = max(dot(n, normalize(toLight)) * .72 + .28, 0.);
  float spell = lambert / (1. + dot(toLight, toLight) * .022);
  spell = floor(spell * 10. + .5) / 10.;
  vec3 night = ambient + key * vec3(.30, .33, .60);
  float cloud = smoothstep(.42, .60, noise2(p.xz * .05 + vec2(uTime * .05, uTime * .018)));
  float sun = mix(1., .42, cloud) * (1. - uStorm * .38);
  vec3 day = mix(vec3(.26, .29, .44), vec3(.44, .52, .72), n.y * .5 + .5) * (1. - uStorm * .2) + key * sun * vec3(1.30, 1.08, .76);
  return albedo * (mix(night, day, uDay) + uLightColor * spell * mix(1., .6, uDay));
}
vec3 fogged(vec3 color, vec3 p) {
  float d = length(p - cameraPosition);
  float low = exp(-max(p.y, 0.) * .22);
  float f = (1. - exp(-pow(d * .0175, 1.8))) * mix(.72, 1., low);
  vec3 haze = mix(vec3(.64, .72, .92), uMood * 1.3, .10 + uStorm * .22) * (1. - uStorm * .24);
  return mix(color, mix(mix(vec3(.022, .017, .062), uMood * .5, .42), haze, uDay), clamp(f * mix(1., .8, uDay), 0., 1.));
}
`;

const WORLD_VERTEX = `
varying vec3 vP;
varying vec3 vN;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.);
  vP = world.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const GLOW_FRAGMENT = `
#undef main
void main() {
  paint();
  vec3 glow = gl_FragColor.rgb * max(gl_FragColor.a, 0.);
  float cover = clamp(max(glow.r, max(glow.g, glow.b)), 0., 1.) * uDay * .9;
  gl_FragColor = vec4(glow * mix(1., .82, uDay), cover);
}
`;

interface MaterialOptions {
  readonly vertex?: string;
  readonly fragment: string;
  readonly uniforms?: Uniforms;
  readonly blend?: "opaque" | "alpha" | "add";
  readonly side?: Side;
  readonly depthTest?: boolean;
}

export function createMaterial(shared: SharedUniforms, options: MaterialOptions) {
  const blend = options.blend ?? "opaque";
  const blending: Blending = blend === "opaque" ? NoBlending : CustomBlending;
  return new ShaderMaterial({
    uniforms: { ...shared, ...options.uniforms },
    vertexShader: COMMON + (options.vertex ?? WORLD_VERTEX),
    fragmentShader: blend === "add" ? `${COMMON}\n#define main paint\n${options.fragment}${GLOW_FRAGMENT}` : COMMON + options.fragment,
    transparent: blend !== "opaque",
    depthWrite: blend === "opaque",
    depthTest: options.depthTest ?? true,
    side: options.side ?? DoubleSide,
    blending,
    blendEquation: AddEquation,
    blendSrc: blend === "add" ? OneFactor : SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: blend === "alpha" ? OneMinusSrcAlphaFactor : OneFactor,
  });
}

export function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createParticles(
  shared: SharedUniforms,
  count: number,
  source: string,
  uniforms: Uniforms,
  blend: "alpha" | "add" = "add",
) {
  const random = randomFrom(count);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("seed", new BufferAttribute(seeds, 4));
  const material = createMaterial(shared, {
    uniforms,
    blend,
    vertex: `
      attribute vec4 seed;
      varying vec4 vColor;
      uniform float uAge;
      uniform float uPower;
      ${source}
      void main() {
        vec3 p = vec3(0.);
        float size = .06;
        vec4 color = vec4(1.);
        particle(seed, p, size, color);
        vColor = color;
        vec4 view = viewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = color.a <= .01 ? 0. : clamp(size * uPixels / max(-view.z, .1), 1., 7.);
        if (color.a <= .01) gl_Position = vec4(2., 2., 2., 1.);
      }
    `,
    fragment: `
      varying vec4 vColor;
      void main() { gl_FragColor = vColor; }
    `,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

export function createGroundDecal(shared: SharedUniforms, size: number, fragment: string, uniforms: Uniforms) {
  const mesh = new Mesh(
    new PlaneGeometry(size, size).rotateX(-Math.PI / 2),
    createMaterial(shared, { fragment, uniforms, blend: "add" }),
  );
  mesh.position.set(FOCUS.x, DAIS_TOP + 0.05, FOCUS.z);
  return mesh;
}

export function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function ramp(value: number, from: number, to: number) {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

export function overshoot(value: number) {
  const t = clamp01(value) - 1;
  return 1 + 2.4 * t * t * t + 1.4 * t * t;
}
