import { BoxGeometry, Color, CylinderGeometry, Group, Mesh, PlaneGeometry, Vector3 } from "three";

import { TORNADO } from "../beats";
import { createMachine } from "./machine";
import {
  clamp01,
  createDebris,
  createMaterial,
  createParticles,
  DAIS_TOP,
  FOCUS,
  glslVector,
  overshoot,
  ramp,
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";

const FACING = -0.28;
const LAPTOP = new Vector3(0, DAIS_TOP, -8.8);
const SCREEN = new Vector3(LAPTOP.x, LAPTOP.y + 1.55, LAPTOP.z - 1.3);
const MACHINE = new Vector3(0.2, 6.5, -8.6);
const MACHINE_SIZE = new Vector3(4.6, 3.2, 1.5);
const LID_OPEN = -0.3;
const LID_SHUT = Math.PI / 2;
const LID_THICK = 0.2;
const RIP = TORNADO.rip.toFixed(2);

const FUNNEL = `
float funnelRadius(float v) { return .42 + 4.3 * pow(v, 1.75) + .22 * sin(v * 9. - uTime * 3.); }
vec2 funnelCenter(float v) {
  return vec2(sin(uTime * 1.1 + v * 3.4) * .9 * v + sin(uTime * .5) * .35 * (1. - v), cos(uTime * .9 + v * 2.7) * .8 * v);
}
`;

const INK = `
vec3 ink(float pick) { return pick < .24 ? vec3(.36, .22, .92) : pick < .42 ? vec3(.02, .56, .76) : pick < .52 ? vec3(.88, .40, .04) : vec3(.62, .60, .74); }
`;

function createFunnel(shared: SharedUniforms, uniforms: Uniforms) {
  const funnel = new CylinderGeometry(1, 1, 1, 48, 42, true).translate(0, 0.5, 0);
  return [1, 0.72, 1.32].map((scale, layer) => {
    const mesh = new Mesh(
      funnel,
      createMaterial(shared, {
        blend: "alpha",
        uniforms: { ...uniforms, uScale: { value: scale }, uLayer: { value: layer } },
        vertex: `
          uniform float uDescent;
          uniform float uScale;
          varying vec2 vUv;
          varying float vFacing;
          ${FUNNEL}
          void main() {
            vUv = uv;
            float v = position.y;
            vec2 center = funnelCenter(v);
            float r = funnelRadius(v) * uScale * mix(.55, 1., uDescent);
            vec3 p = vec3(center.x + position.x * r, ${DAIS_TOP} + v * 13.5, -12. + center.y + position.z * r);
            vFacing = abs(dot(normalize(vec3(position.x, 0., position.z)), normalize(cameraPosition - p)));
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          }
        `,
        fragment: `
          uniform float uDescent;
          uniform float uPower;
          uniform float uLayer;
          uniform float uBolt;
          varying vec2 vUv;
          varying float vFacing;
          void main() {
            float turns = vUv.x * 6.;
            float speed = uTime * (2.7 - uLayer * .5);
            float a = noise2(vec2(mod(turns + speed + vUv.y * 5., 6.), vUv.y * 15. - uTime * 1.4 + uLayer * 7.));
            float b = noise2(vec2(mod(turns * 2. + speed * 1.7 + vUv.y * 9., 12.), vUv.y * 34. - uTime * 2.));
            float n = a * .65 + b * .35;
            vec3 color = mix(vec3(.10, .07, .24), vec3(.42, .33, .92), smoothstep(.34, .68, n));
            color = mix(color, vec3(.16, .66, .98), smoothstep(.66, .82, n) * (1. - uLayer * .2));
            color *= mix(1.45, .7, smoothstep(.0, .75, vFacing));
            color += uLightColor * .035 * (1. - vUv.y) + uBolt * vec3(.16, .14, .34);
            float tip = 1. - uDescent;
            float edge = smoothstep(tip - .02, tip + .05, vUv.y) * smoothstep(1., .62, vUv.y);
            float alpha = smoothstep(.36 + uLayer * .07, .60, n) * edge * mix(.92, .55, vUv.y);
            gl_FragColor = vec4(color, alpha * uPower);
          }
        `,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = layer === 1 ? 1 : 2 + layer;
    return mesh;
  });
}

function createCode(shared: SharedUniforms, uniforms: Uniforms) {
  return createDebris(
    shared,
    620,
    `uniform float uAge;
    uniform float uPower;
    ${FUNNEL}
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float seat = fract(s.w * 11.3);
      vec3 bar = vec3(.24 + s.w * s.w * 1.1, .13, .07);
      float tilt = (s.z - .5) * 1.1 + sin(uAge * 2. + s.x * 20.) * .3;
      if (seat < .64) {
        float early = step(s.z, .10);
        float birth = mix(${RIP} + ${TORNADO.freeze.toFixed(2)} + s.z * s.z * 1.15, .35 + s.y * .5, early);
        float k = (uAge - birth) / (1.15 + s.w * .5);
        if (k <= 0. || k >= 1.) return;
        float across = (s.x - .5) * 3.;
        vec3 home = ${glslVector(SCREEN)} + vec3(across * ${Math.cos(FACING).toFixed(3)}, (s.y - .5) * 1.7, across * ${(-Math.sin(FACING)).toFixed(3)});
        float v = k * .56;
        float angle = 1.2 - k * 13. + s.x * 1.8;
        float r = funnelRadius(v) * (1.05 + s.w * .3) + .35;
        vec2 center = funnelCenter(v);
        vec3 swirl = vec3(center.x + cos(angle) * r, 1.6 + v * 11., -12. + center.y + sin(angle) * r);
        vec3 dock = ${glslVector(MACHINE)} + vec3((s.x - .5) * 3.6, (s.y - .5) * 2.4, .8);
        float leave = smoothstep(0., .26, k);
        float land = smoothstep(.70, 1., k);
        p = mix(mix(home, swirl, leave), dock, land * land);
        size = bar * 1.3 * smoothstep(0., .05, k) * smoothstep(1., .93, k) * uPower;
        spin = vec2(tilt * leave * (1. - land), mix(${(-FACING).toFixed(2)}, angle + 1.5708, leave * (1. - land)));
        return;
      }
      float life = fract(s.y + uAge * (.055 + s.z * .06));
      float v = pow(life, .85);
      float angle = -(s.x * 6.283 + uAge * (3.4 - v * 1.7) + v * 7.);
      float r = funnelRadius(v) * (1.02 + s.w * .5) + .35;
      vec2 center = funnelCenter(v);
      p = vec3(center.x + cos(angle) * r, ${DAIS_TOP} + .2 + v * 12.5, -12. + center.y + sin(angle) * r);
      size = bar * smoothstep(0., .08, life) * smoothstep(1., .85, life) * uPower * smoothstep(${RIP}, ${(TORNADO.rip + 0.7).toFixed(2)}, uAge);
      spin = vec2(tilt, angle + 1.5708);
    }`,
    `${INK}
    void main() {
      vec3 color = ink(vPick);
      gl_FragColor = vec4(fogged(color * .85 + shade(color, normalize(vN), vP) * .7, vP), 1.);
    }`,
    uniforms,
  );
}

function createLaptop(shared: SharedUniforms, uniforms: Uniforms) {
  const laptop = new Group();
  const part = (depth: number, height: number, screen: boolean) =>
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vN;
        varying vec3 vFace;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vFace = normal;
          vec4 world = modelMatrix * vec4(position, 1.);
          vP = world.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        uniform float uDrain;
        uniform float uBolt;
        varying vec3 vP;
        varying vec3 vN;
        varying vec3 vFace;
        varying vec2 vUv;
        ${INK}
        void main() {
          vec3 color = shade(vec3(.30, .29, .38), normalize(vN), vP) + uBolt * vec3(.35, .32, .5);
          vec2 e = min(vUv, 1. - vUv) * vec2(3.8, ${Math.max(depth, height).toFixed(2)});
          ${
            screen
              ? `if (vFace.z > .5) {
            float bezel = step(min(e.x, e.y), .12);
            float y = (.92 - vUv.y) / .84 * 8.;
            float row = floor(y);
            float x = (vUv.x - .08) / .84;
            float indent = floor(hash11(row * 3.1 + 2.) * 3.) * .08;
            float lit = step(uDrain * 1.04, hash21(vec2(row, floor(x * 7.)))) * step(uDrain, .99);
            float text = step(0., row) * step(row, 7.) * step(indent, x) * step(x, indent + .3 + .5 * hash11(row + 4.)) * step(.3, fract(y)) * step(fract(y), .74);
            vec3 glass = vec3(.035, .030, .085) * (1. - uDrain * .75);
            color = mix(glass + text * lit * ink(hash11(row * 5.3 + 1.)) * 1.9, vec3(.012, .010, .022), bezel);
          }`
              : `if (vFace.y > .5) {
            vec2 key = fract(vUv * vec2(13., 7.));
            float board = step(.05, vUv.x) * step(vUv.x, .95) * step(.38, vUv.y) * step(vUv.y, .94);
            float pad = step(.36, vUv.x) * step(vUv.x, .64) * step(.06, vUv.y) * step(vUv.y, .30);
            color *= 1. - board * step(.16, min(key.x, key.y)) * .72 - pad * .25;
          } else if (vFace.z > .5) {
            float lamp = step(abs(vUv.x - .5), .09) * step(abs(vUv.y - .5), .2);
            color += lamp * mix(vec3(.5, .45, .9), vec3(1.5, 1.4, 2.) * (.55 + .45 * sin(uTime * 2.2)), step(.99, uDrain));
          }`
          }
          gl_FragColor = vec4(fogged(color, vP), 1.);
        }
      `,
    });
  const base = new Mesh(new BoxGeometry(3.8, 0.3, 2.6).translate(0, 0.15, 0), part(2.6, 0, false));
  const lid = new Mesh(new BoxGeometry(3.8, 2.6, LID_THICK).translate(0, 1.3, LID_THICK / 2), part(0, 2.6, true));
  lid.position.set(0, 0.3, -1.3);
  laptop.add(base, lid);
  laptop.position.copy(LAPTOP);
  return { laptop, lid };
}

function createBolt(shared: SharedUniforms, uniforms: Uniforms) {
  const bolt = new Mesh(
    new PlaneGeometry(1, 1, 1, 30),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      vertex: `
        varying float vAcross;
        void main() {
          float v = position.y + .5;
          vAcross = position.x;
          vec3 p = mix(${glslVector(SCREEN)}, vec3(1.8, 15., -12.), v);
          float loose = sin(v * 3.14159);
          p.x += ((noise2(vec2(v * 7., 3.)) - .5) * 4.4 + (noise2(vec2(v * 26., 9.)) - .5) * 1.1) * loose;
          p.x += position.x * mix(.30, .55, v);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }
      `,
      fragment: `
        uniform float uBolt;
        varying float vAcross;
        void main() {
          float heart = smoothstep(.5, .1, abs(vAcross));
          gl_FragColor = vec4(mix(vec3(.7, .5, 2.2), vec3(3.), heart), heart * uBolt);
        }
      `,
    }),
  );
  bolt.frustumCulled = false;
  return bolt;
}

const STORM = new Color("#8f7bff");
const BOLT = new Color("#efeaff");
const CLOUD = new Color("#5a46c4");

export function createTornado(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = {
    uAge: { value: 0 },
    uPower: { value: 0 },
    uDescent: { value: 0 },
    uDrain: { value: 0 },
    uBolt: { value: 0 },
    uTyped: { value: 0 },
    uAwake: { value: 0 },
  };
  const { laptop, lid } = createLaptop(shared, uniforms);
  const machine = createMachine(shared, MACHINE_SIZE, uniforms);
  const bolt = createBolt(shared, uniforms);
  group.add(
    laptop,
    machine,
    bolt,
    createCode(shared, uniforms),
    ...createFunnel(shared, uniforms),
    createParticles(
      shared,
      760,
      `uniform float uDescent;
      ${FUNNEL}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float kind = fract(s.w * 9.7);
        if (kind < .16) {
          float t = uAge - ${TORNADO.close.toFixed(2)};
          float life = t / (.5 + s.z * .6);
          if (life < 0. || life > 1.) { color = vec4(0.); return; }
          float a = s.x * 6.283;
          p = ${glslVector(LAPTOP)} + vec3(cos(a) * 2., .15, sin(a) * 1.4) * (1. + (1. - exp(-t * 4.)) * (.5 + s.y));
          p.y += s.y * t * 1.1;
          size = .10 * (1. - life * .5);
          color = vec4(vec3(.75, .70, 1.05), (1. - life) * uPower * .8);
          return;
        }
        float ground = step(.55, s.w);
        float life = fract(s.y + uAge * (.18 + s.z * .3));
        float angle = -(s.x * 6.283 + uAge * (4. + s.z * 2.5));
        float v = life * .95;
        float r = mix(funnelRadius(v) * (1. + s.z * .45), mix(7.5, .7, life * life), ground);
        vec2 center = funnelCenter(mix(v, 0., ground));
        p = vec3(center.x + cos(angle) * r, .4 + mix(v * 13., pow(life, 4.) * 1.6 + s.z * .4, ground), -12. + center.y + sin(angle) * r);
        size = .07;
        float shown = mix(step(1. - uDescent, v), uDescent, ground);
        color = vec4(mix(vec3(.45, .36, 1.), vec3(.4, 1., 1.25), s.z), sin(life * 3.14159) * uPower * .9 * shown);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: TORNADO.duration,
    stillAge: 5,
    update(age, power, out) {
      const struck = age >= TORNADO.rip;
      const clock = struck ? Math.max(TORNADO.rip, age - TORNADO.freeze) : age;
      const after = clock - TORNADO.rip;
      const pull = clamp01(age / TORNADO.rip);
      const shut = clamp01((age - TORNADO.close + 0.22) / 0.22) ** 3;
      const clap = age - TORNADO.close;
      const thump = clap > 0 ? Math.exp(-clap * 7) : 0;
      const awake = ramp(age, TORNADO.wake, TORNADO.wake + 0.35);
      const strike = !struck || after > 0.24 ? 0 : after < 0.07 ? 1 : after < 0.12 ? 0.15 : 0.7 * (1 - (after - 0.12) / 0.12);
      uniforms.uAge!.value = clock;
      uniforms.uPower!.value = power;
      uniforms.uDescent!.value = pull * pull;
      uniforms.uDrain!.value = struck ? 0.12 + ramp(after, 0, 0.9) * 0.9 : ramp(age, 0.35, TORNADO.rip) * 0.12;
      uniforms.uBolt!.value = strike * power;
      uniforms.uAwake!.value = awake;
      uniforms.uTyped!.value = Math.max(0, age - TORNADO.wake) * 2.4;
      bolt.visible = strike > 0;

      const lift = struck ? Math.max(0, Math.sin(Math.min(after / 0.42, 1) * Math.PI)) * 0.55 : pull ** 3 * 0.18;
      const rattle = struck ? Math.exp(-after * 4) : pull ** 2;
      const appear = overshoot((age - 0.02) / 0.35) * power;
      laptop.scale.setScalar(Math.max(0.001, appear));
      laptop.position.y = LAPTOP.y + lift;
      laptop.rotation.set(-lift * 0.25, FACING, Math.sin(age * 58) * 0.022 * rattle);
      lid.position.y = 0.3 + LID_THICK * shut;
      lid.rotation.x = LID_OPEN + Math.sin(age * 41) * 0.05 * rattle + (LID_SHUT - LID_OPEN) * shut - Math.sin(Math.min(1, Math.max(0, clap) / 0.16) * Math.PI) * 0.06;

      const arrival = overshoot((clock - TORNADO.arrive + 0.62) / 0.62);
      machine.visible = clock > TORNADO.arrive - 0.62;
      machine.scale.setScalar(Math.max(0.001, Math.min(1, arrival) * power));
      machine.position.set(MACHINE.x, MACHINE.y + (1 - arrival) * 5 + Math.sin(age * 1.3) * 0.12, MACHINE.z);
      machine.rotation.set(0.06, FACING + (1 - arrival) * 1.6 + Math.sin(age * 0.8) * 0.03, Math.sin(age * 1.1) * 0.025);

      out.shockPos.copy(SCREEN);
      out.mood.copy(CLOUD);
      out.cast = 1 - ramp(age, 1.6, 2.3);
      if (!struck) {
        out.lightPos.set(FOCUS.x, 3, LAPTOP.z + 2);
        out.lightColor.copy(STORM);
        out.lightPower = 2 + pull * 3;
        out.dim = pull * 0.5;
        out.push = pull ** 2 * 1.1;
        out.zoom = pull ** 2 * 0.04;
        out.shake = pull ** 3 * 0.22;
        out.wind = 0.4 + pull * 1.7;
        return;
      }
      const hit = after > 0 ? Math.exp(-after * 4.5) : 1;
      out.lightPos.set(FOCUS.x, 3.4 + awake * 1.4, FOCUS.z + 3.2);
      out.lightColor.copy(STORM).lerp(BOLT, hit);
      out.lightPower = 7 + hit * 6;
      out.flash = strike * 0.2;
      if (after <= 0) {
        out.push = 1.1;
        out.zoom = 0.04;
        out.pace = 0;
        return;
      }
      out.wind = 1.3 + 1.2 * Math.exp(-after * 0.9);
      out.shake = Math.max(0.03, 0.8 * Math.exp(-after * 4.5), thump * 0.3);
      out.push = -1 * Math.exp(-after * 2.4) - thump * 0.25;
      out.zoom = -0.05 * Math.exp(-after * 2.8);
      out.roll = 0.035 * Math.exp(-after * 3.2) * Math.cos(after * 15);
      out.shockRadius = after * 1.4;
      out.shockPower = Math.exp(-after * 3.2);
      const ring = clap > 0 ? clap : after;
      out.quakeRadius = 26 * (1 - Math.exp(-ring * 1.7));
      out.quakePower = (clap > 0 ? 0.5 : 1.2) * Math.exp(-ring * 1.5);
      out.pace = 0.5 + 0.5 * ramp(after, 0.15, 0.6);
    },
  };
}
