import {
  ClampToEdgeWrapping,
  Color,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  type Texture,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

import type { SharedUniforms } from "./shared";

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

const RAYS_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uSource;
uniform float uDay;
void main() {
  vec2 stride = (uSource - vUv) * .9 / 24.;
  float jitter = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
  vec2 at = vUv + stride * jitter;
  float light = 0., weight = 1.;
  for (int i = 0; i < 24; i++) {
    vec4 c = texture2D(tMap, at);
    vec2 inside = step(abs(at - .5), vec2(.5));
    float peak = max(c.r, max(c.g, c.b));
    light += step(c.a, .1) * smoothstep(mix(.5, 1.7, uDay), mix(1.1, 2.7, uDay), peak) * weight * inside.x * inside.y;
    weight *= .955;
    at += stride;
  }
  gl_FragColor = vec4(vec3(light / 24.), 1.);
}
`;

const COMPOSITE_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform vec2 uCover;
uniform vec4 uShock;
uniform vec3 uTint;
uniform vec2 uMist;
uniform float uMistReach;
uniform float uRays;
uniform float uFlash;
uniform float uImpact;
uniform float uDim;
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
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec3 film(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
vec3 curtain(float y) {
  vec3 night = mix(vec3(.031, .027, .059), vec3(.102, .075, .220), smoothstep(1., .38, y));
  night = mix(vec3(.043, .078, .086), night, smoothstep(0., .38, y));
  vec3 day = mix(vec3(.812, .878, .969), vec3(.373, .576, .902), smoothstep(.42, 1., y));
  day = mix(vec3(.561, .733, .416), day, smoothstep(0., .42, y));
  return mix(night, day, uDay);
}

void main() {
  vec2 uv = vUv;
  vec2 screen = uv / uCover;
  float grid = bayer(gl_FragCoord.xy);
  float aspect = uSize.x / uSize.y;
  vec2 offset = (screen - uShock.xy) * vec2(aspect, 1.);
  float r = length(offset);
  float band = (r - uShock.z) / .11;
  float push = exp(-band * band) * uShock.w;
  vec2 bend = r > .001 ? offset / r / vec2(aspect, 1.) : vec2(0.);
  uv -= bend * push * .055;
  uv.x += uGhost * sin(screen.y * 46. + uTime * 2.4) * .0022;
  vec2 texel = 1. / uSize;
  vec2 snapped = clamp((floor(uv * uSize) + .5) * texel, texel * .5, 1. - texel * .5);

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

  color += texture2D(tBloom, uv).rgb * mix(.30, .22, uDay);
  color += texture2D(tRays, uv).r * uRays * mix(vec3(.62, .56, 1.25), vec3(1.9, 1.35, .72), uDay);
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

  color *= 1. - uDim * mix(.80, .62, uDay) * smoothstep(.02, .55, r);

  if (uMist.x + uMist.y > .002) {
    vec2 drift = screen * vec2(aspect * 2.2, 3.4);
    float wisp = noise(drift + vec2(uTime * .10, -uTime * .04)) * .62 + noise(drift * 2.3 - vec2(uTime * .16, 0.)) * .38 - .5;
    float left = smoothstep(.62, .24, screen.x / uMistReach + wisp * .20) * uMist.x;
    float right = smoothstep(.62, .24, (1. - screen.x) / uMistReach + wisp * .20) * uMist.y;
    vec3 veil = mix(vec3(.043, .043, .059) + uTint * .10, vec3(.918, .930, .988) + (uTint - .3) * .10, uDay);
    color = mix(color, veil, max(left, right) * mix(.88, .80, uDay));
  }

  if (uImpact > .5) {
    vec3 ink = mix(vec3(.027, .020, .051), vec3(.955, .945, .98), uDay);
    vec3 paper = mix(vec3(.91, .90, .94), vec3(.075, .055, .14), uDay);
    vec2 way = r > .001 ? offset / r : vec2(0., 1.);
    float ray = step(.60, noise(way * 13.)) * smoothstep(.16, .42, r + noise(way * 31.) * .16);
    vec2 slip = bend * texel * 5.;
    float solid = step(here, 30.);
    float ahead = step(viewZ(clamp(snapped + slip, 0., 1.)), 30.);
    float behind = step(viewZ(clamp(snapped - slip, 0., 1.)), 30.);
    float side = step(viewZ(clamp(snapped + slip.yx * vec2(1., -1.), 0., 1.)), 30.);
    color = paper;
    color = mix(color, vec3(.13, .83, .93), ahead);
    color = mix(color, vec3(.96, .71, .27), side);
    color = mix(color, vec3(.65, .55, .98), behind);
    color = mix(color, ink, max(solid, ray * (1. - max(ahead, behind))));
    color = mix(color, paper, step(r, .035));
    color = mix(color, paper, solid * step(1.25, dot(texture2D(tScene, snapped).rgb, vec3(.34))));
  }

  float reveal = uFade * 1.75 - length((screen - vec2(.62, .34)) * vec2(aspect, 1.)) * .55 - grid * .16;
  color = reveal > 0. ? color + (uTint * .8 + .08) * smoothstep(.09, 0., reveal) * step(uFade, .999) : curtain(screen.y);
  float levels = mix(30., 42., uDay);
  gl_FragColor = vec4(floor(color * levels + grid) / levels, 1.);
}
`;

const PRESENT_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uCover;
void main() { gl_FragColor = vec4(texture2D(tMap, vUv * uCover).rgb, 1.); }
`;

export interface Finish {
  readonly tint: Color;
  readonly flash: number;
  readonly impact: number;
  readonly dim: number;
  readonly ghost: number;
  readonly fade: number;
  readonly rays: number;
}

export class Post {
  readonly target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthTexture: new DepthTexture(1, 1, UnsignedIntType),
  });
  readonly shock = new Vector4();
  readonly mist = new Vector2();
  readonly mistReach = { value: 1 };
  readonly source = new Vector2();
  private readonly frame = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  private readonly down: WebGLRenderTarget[] = [];
  private readonly up: WebGLRenderTarget[] = [];
  private readonly rays: WebGLRenderTarget;
  private readonly cover = new Vector2(1, 1);
  readonly size = new Vector2(1, 1);
  private readonly tint = new Vector3();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly brightPass: ShaderMaterial;
  private readonly downPass: ShaderMaterial;
  private readonly upPass: ShaderMaterial;
  private readonly raysPass: ShaderMaterial;
  private readonly compositePass: ShaderMaterial;
  private readonly presentPass: ShaderMaterial;

  constructor(
    private readonly renderer: WebGLRenderer,
    shared: SharedUniforms,
  ) {
    const smooth = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, depthBuffer: false } as const;
    for (let i = 0; i < 5; i++) {
      this.down.push(new WebGLRenderTarget(1, 1, smooth));
      if (i < 4) this.up.push(new WebGLRenderTarget(1, 1, smooth));
    }
    this.rays = new WebGLRenderTarget(1, 1, smooth);
    const { uDay, uTime } = shared;
    const pass = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"]) =>
      new ShaderMaterial({ vertexShader: FULLSCREEN_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
    this.brightPass = pass(BRIGHT_FRAGMENT, { tMap: { value: this.target.texture }, uDay });
    this.downPass = pass(DOWN_FRAGMENT, { tMap: { value: null }, uTexel: { value: new Vector2() } });
    this.upPass = pass(UP_FRAGMENT, { tMap: { value: null }, tBase: { value: null }, uTexel: { value: new Vector2() } });
    this.raysPass = pass(RAYS_FRAGMENT, { tMap: { value: this.target.texture }, uSource: { value: this.source }, uDay });
    this.compositePass = pass(COMPOSITE_FRAGMENT, {
      tScene: { value: this.target.texture },
      tBloom: { value: this.up[0]?.texture ?? null },
      tRays: { value: this.rays.texture },
      tDepth: { value: this.target.depthTexture },
      uSize: { value: this.size },
      uCover: { value: this.cover },
      uShock: { value: this.shock },
      uTint: { value: this.tint },
      uMist: { value: this.mist },
      uMistReach: this.mistReach,
      uRays: { value: 0 },
      uFlash: { value: 0 },
      uImpact: { value: 0 },
      uDim: { value: 0 },
      uGhost: { value: 0 },
      uFade: { value: 0 },
      uTime,
      uDay,
    });
    this.presentPass = pass(PRESENT_FRAGMENT, { tMap: { value: this.frame.texture }, uCover: { value: this.cover } });
    this.quad.frustumCulled = false;
  }

  resize(deviceWidth: number, deviceHeight: number, pixel: number) {
    const width = Math.ceil(deviceWidth / pixel);
    const height = Math.ceil(deviceHeight / pixel);
    this.size.set(width, height);
    this.cover.set(deviceWidth / (width * pixel), deviceHeight / (height * pixel));
    this.target.setSize(width, height);
    this.frame.setSize(width, height);
    const shrink = (target: WebGLRenderTarget, step: number) => target.setSize(Math.max(1, width >> step), Math.max(1, height >> step));
    this.down.forEach((target, i) => shrink(target, i + 1));
    this.up.forEach((target, i) => shrink(target, i + 1));
    shrink(this.rays, 1);
    return { width, height };
  }

  render({ tint, flash, impact, dim, ghost, fade, rays }: Finish) {
    this.draw(this.brightPass, this.down[0]!);
    for (let i = 1; i < this.down.length; i++) this.blur(this.downPass, this.down[i - 1]!, 1, this.down[i]!);
    let source = this.down.at(-1)!;
    for (let i = this.up.length - 1; i >= 0; i--) {
      this.upPass.uniforms.tBase!.value = this.down[i]!.texture;
      this.blur(this.upPass, source, 0.5, this.up[i]!);
      source = this.up[i]!;
    }
    const { uniforms } = this.compositePass;
    uniforms.uRays!.value = rays;
    if (rays > 0.01) this.draw(this.raysPass, this.rays);
    this.tint.set(tint.r, tint.g, tint.b);
    uniforms.uFlash!.value = flash;
    uniforms.uImpact!.value = impact;
    uniforms.uDim!.value = dim;
    uniforms.uGhost!.value = ghost;
    uniforms.uFade!.value = fade;
    this.draw(this.compositePass, this.frame);
    this.draw(this.presentPass, null);
  }

  dispose() {
    for (const target of [this.target, this.frame, this.rays, ...this.down, ...this.up]) target.dispose();
    this.target.depthTexture?.dispose();
    for (const pass of [this.brightPass, this.downPass, this.upPass, this.raysPass, this.compositePass, this.presentPass]) pass.dispose();
    this.quad.geometry.dispose();
  }

  private blur(pass: ShaderMaterial, source: WebGLRenderTarget, spread: number, target: WebGLRenderTarget) {
    const texture: Texture = source.texture;
    pass.uniforms.tMap!.value = texture;
    const texel: Vector2 = pass.uniforms.uTexel!.value;
    texel.set(spread / source.width, spread / source.height);
    this.draw(pass, target);
  }

  async warm() {
    for (const material of [this.brightPass, this.downPass, this.upPass, this.raysPass, this.compositePass, this.presentPass]) {
      this.quad.material = material;
      this.renderer.setRenderTarget(material === this.presentPass ? null : this.frame);
      await this.renderer.compileAsync(this.quad, this.camera);
    }
  }

  private draw(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.camera);
  }
}
