import {
  Color,
  Group,
  IcosahedronGeometry,
  Mesh,
  PlaneGeometry,
} from "three";

import { BLAST } from "../beats";
import {
  CASTER,
  clamp01,
  createDebris,
  createMaterial,
  createParticles,
  glslVector,
  OVERHEAD,
  ramp,
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";

const CORE = glslVector(OVERHEAD);
const WAVE_REACH = 32;
const WAVE_PACE = 1.7;
const SHARDS = 110;

const ACCENT = `
vec3 accent(float pick) { return pick < .34 ? vec3(.62, .36, 1.9) : pick < .67 ? vec3(.04, .95, 1.35) : vec3(1.9, .74, .08); }
`;

function createWaves(shared: SharedUniforms, uniforms: Uniforms) {
  return [0.1, 0.5, 0.9].map((pick, order) => {
    const wave = new Mesh(
      new PlaneGeometry(1, 1, 128, 6),
      createMaterial(shared, {
        blend: "add",
        uniforms,
        vertex: `
          uniform float uAfter;
          varying vec2 vUv;
          varying float vLife;
          varying float vReach;
          varying float vNear;
          void main() {
            vUv = uv;
            float t = uAfter - ${(order * 0.09).toFixed(2)};
            vLife = t;
            float reach = .7 + ${WAVE_REACH.toFixed(1)} * (1. - exp(-max(t, 0.) * ${WAVE_PACE.toFixed(1)}));
            vReach = reach;
            float a = uv.x * 6.28318;
            float tooth = noise2(vec2(cos(a), sin(a)) * 26. + uTime * 2.) * .55 + .45;
            float height = (1.1 + reach * .13) * tooth;
            float curl = uv.y * uv.y * (.5 + reach * .05);
            vec3 p = vec3(sin(a) * (reach - curl), .1 + uv.y * height, ${CASTER.z.toFixed(1)} + cos(a) * (reach - curl));
            vNear = smoothstep(2.5, 8., distance(p, cameraPosition));
            gl_Position = t < 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
          }
        `,
        fragment: `
          uniform float uPower;
          varying float vNear;
          varying vec2 vUv;
          varying float vLife;
          varying float vReach;
          ${ACCENT}
          void main() {
            vec2 cell = floor(vec2(vUv.x * vReach * 26., vUv.y * 14.));
            float grain = hash21(cell + floor(uTime * 18.));
            float crest = smoothstep(.72, .97, vUv.y) * step(.18 + max(vLife, 0.) * 1.1, noise2(vec2(vUv.x * vReach * 14., uTime * 9.)));
            float foot = smoothstep(.16, 0., vUv.y);
            float streak = step(.62, noise2(vec2(vUv.x * vReach * 9., vUv.y * 2. - vLife * 7.)));
            float fade = exp(-max(vLife, 0.) * 2.6) * smoothstep(.72, .28, vLife) * step(0., vLife) * vNear;
            float body = streak * step(vUv.y * .85, grain) * .42;
            gl_FragColor = vec4(accent(${pick.toFixed(1)}) * (1. + crest), (crest * .95 + foot * .55 + body) * fade * uPower);
          }
        `,
      }),
    );
    wave.frustumCulled = false;
    return wave;
  });
}

function createShards(shared: SharedUniforms, uniforms: Uniforms) {
  return createDebris(
    shared,
    SHARDS,
    `uniform float uAfter;
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float t = max(uAfter, 0.);
      float life = t / (1.5 + s.w * 1.7);
      float a = s.x * 6.28318;
      float rise = s.y * 1.15 - .18;
      float reach = (5. + s.z * 17.) * (1. - exp(-t * 2.3)) / 1.5;
      p = ${CORE} - vec3(0., .9, 0.) + normalize(vec3(sin(a), rise, cos(a))) * reach;
      p.y = max(p.y - t * t * (.7 + s.w * 1.3), .25);
      size = vec3(.22 + s.z * .62, .085, .085) * step(0., uAfter) * smoothstep(1., .7, life);
      spin.x = (s.w - .5) * 16. * (1. - exp(-t * 1.4)) + s.x * 9.;
      spin.y = spin.x * .7 + a;
    }`,
    `${ACCENT}
    void main() {
      float tone = vN.y > .4 ? 1.25 : vN.x > .3 ? .5 : .82;
      gl_FragColor = vec4(accent(vPick) * tone, 1.);
    }`,
    uniforms,
  );
}

function createCore(shared: SharedUniforms, uniforms: Uniforms) {
  const core = new Mesh(
    new IcosahedronGeometry(1, 3),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uHeat;
        uniform float uPower;
        varying vec3 vP;
        varying vec3 vN;
        ${ACCENT}
        void main() {
          float facing = abs(dot(normalize(vN), normalize(cameraPosition - vP)));
          float swirl = fract(atan(vN.x, vN.z) / 6.28318 + vN.y * .6 + uTime * 1.7);
          vec3 color = mix(accent(swirl), vec3(2.6, 2.4, 3.), smoothstep(.45, .95, facing) * uHeat);
          gl_FragColor = vec4(color, smoothstep(0., .5, facing) * uPower);
        }
      `,
    }),
  );
  core.position.copy(OVERHEAD);
  return core;
}

function createDome(shared: SharedUniforms, uniforms: Uniforms) {
  const dome = new Mesh(
    new IcosahedronGeometry(1, 4),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uAfter;
        uniform float uPower;
        varying vec3 vP;
        varying vec3 vN;
        void main() {
          float rim = 1. - abs(dot(normalize(vN), normalize(cameraPosition - vP)));
          float shell = smoothstep(.55, .95, rim);
          gl_FragColor = vec4(vec3(1.5, 1.35, 2.1), shell * exp(-uAfter * 7.) * uPower * .8);
        }
      `,
    }),
  );
  dome.position.copy(OVERHEAD);
  return dome;
}

const GATHER_LIGHT = new Color("#8f74ff");
const HIT_LIGHT = new Color("#efe6ff");

export function createDeafeningBlast(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = {
    uAge: { value: 0 },
    uAfter: { value: -1 },
    uPower: { value: 0 },
    uHeat: { value: 0 },
  };
  const core = createCore(shared, uniforms);
  const dome = createDome(shared, uniforms);
  const shards = createShards(shared, uniforms);
  group.add(
    core,
    dome,
    shards,
    ...createWaves(shared, uniforms),
    createParticles(
      shared,
      1100,
      `uniform float uAfter;
      ${ACCENT}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float arm = floor(s.x * 3.);
        if (uAfter < 0.) {
          float k = (uAge - s.y * .52) / .40;
          if (k <= 0. || k >= 1.) { color = vec4(0.); return; }
          float reach = mix(4.6 + s.z * 3., 0., k * k);
          float a = arm * 2.0944 + (s.w - .5) * .55 + k * 2.4 + uAge * 1.6;
          p = ${CORE} + vec3(sin(a) * reach, (s.z - .62) * 3.4 * (1. - k * k), cos(a) * reach);
          size = mix(.075, .035, k);
          color = vec4(accent(arm / 3. + .1) * 1.3, smoothstep(0., .25, k) * uPower);
          return;
        }
        float life = uAfter / (1.3 + s.w * 3.2);
        if (life > 1.) { color = vec4(0.); return; }
        float a = s.x * 6.28318 * 7.;
        float rise = s.y * 1.5 - .35;
        vec3 way = normalize(vec3(sin(a), rise, cos(a)));
        float reach = (3. + s.z * 15.) * (1. - exp(-uAfter * 2.8)) / 1.6;
        p = ${CORE} - vec3(0., .7, 0.) + way * reach;
        p.x += sin(uAfter * 1.3 + s.w * 40.) * .35 * life;
        p.y = max(p.y - uAfter * uAfter * (.22 + s.w * .34), .3 + s.z * .3);
        size = .04 + s.w * .045;
        float glint = .55 + .45 * step(.4, fract(s.y * 13. + uAfter * 2.6));
        color = vec4(accent(fract(s.w * 5.7)) * (1. + exp(-uAfter * 5.) * 1.6), (1. - life) * glint * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: BLAST.duration,
    stillAge: BLAST.impact + BLAST.freeze + 0.24,
    update(age, power, out) {
      const after = age - BLAST.impact - BLAST.freeze;
      const pull = clamp01(age / BLAST.gathered) ** 2;
      const silent = age >= BLAST.gathered && age < BLAST.impact;
      const struck = age >= BLAST.impact;
      uniforms.uAge!.value = age;
      uniforms.uAfter!.value = after;
      uniforms.uPower!.value = power;
      uniforms.uHeat!.value = pull;
      core.visible = !struck;
      core.scale.setScalar(silent ? 0.13 : 0.02 + pull * (0.4 + Math.sin(age * 70) * 0.03));
      dome.visible = after > 0 && after < 0.8;
      dome.scale.setScalar(Math.max(0.001, 8 * (1 - Math.exp(-Math.max(0, after) * 8))));
      shards.visible = after > 0 && after < 3.4;
      out.shockPos.copy(OVERHEAD);
      out.mood.set("#4a38a8");

      if (!struck) {
        out.lightPos.set(0, 4.1, 0.9);
        out.lightColor.copy(GATHER_LIGHT);
        out.lightPower = silent ? 1.2 : 1.4 + pull * 6;
        out.cast = ramp(age, 0.05, 0.6);
        out.wind = silent ? 0 : -0.9 * pull;
        out.dim = silent ? 1 : pull * 0.8;
        out.shake = silent ? 0 : pull * pull * 0.12;
        out.push = silent ? 1.5 : pull * 1.3;
        out.zoom = silent ? 0.09 : pull * 0.06;
        out.shockRadius = 0.12;
        out.shockPower = -pull * 0.7;
        out.pace = silent ? 0.1 : 1;
        return;
      }

      if (after <= 0) {
        out.cast = 1;
        out.impact = 1;
        out.pace = 0;
        out.push = 1.5;
        out.zoom = 0.09;
        return;
      }

      out.thrust = ramp(after, 0, 0.07) * (1 - ramp(after, 0.9, 1.8));
      out.cast = 1 - ramp(after, 0, 0.07);
      out.lightPos.set(0, 4.4, 0.2);
      out.lightColor.copy(HIT_LIGHT).lerp(GATHER_LIGHT, ramp(after, 0.1, 1.4));
      out.lightPower = 1.6 + 11 * Math.exp(-after * 3);
      out.mood.lerp(HIT_LIGHT, 0.4 * Math.exp(-after * 2.4));
      out.flash = 0.42 * Math.exp(-after * 9);
      out.shake = 0.95 * Math.exp(-after * 4);
      out.push = -1.1 * Math.exp(-after * 2.4);
      out.zoom = -0.07 * Math.exp(-after * 3);
      out.roll = 0.05 * Math.exp(-after * 3.2) * Math.cos(after * 15);
      out.brace = Math.exp(-after * 5.5);
      out.wind = 0.15 + 2.1 * Math.exp(-after * 1.6);
      out.shockRadius = after * 1.5;
      out.shockPower = 1.3 * Math.exp(-after * 2.6);
      out.quakeRadius = WAVE_REACH * (1 - Math.exp(-after * WAVE_PACE));
      out.quakePower = 1.5 * Math.exp(-after * 1.3);
      out.pace = 0.35 + 0.65 * ramp(after, 0.3, 1.3);
    },
  };
}
