import { BoxGeometry, Color, Group, Mesh, Vector3 } from "three";

import { ICE } from "../beats";
import { createMachine, MACHINE_FACE } from "./machine";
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
  randomFrom,
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";
import { createShards, createSnow, type Shard } from "./spells-ice-storm";

const SPAN = 8.6;
const CONTACT = new Vector3(-0.2, 2.75, -8.5);
const MACHINE = new Vector3(1, 2.75, -13.6);
const MACHINE_SIZE = new Vector3(5.6, 4, 1.8);
const KEY_START = new Vector3(-5.2, 3.5, 1.4);
const KEY_REST = new Vector3(-3.3, 3, -4.8);
const CHIPS = 90;

const CRACKS = `
uniform float uCrack;
uniform float uShock;
float cracks(vec2 q) {
  float r = length(q);
  float turn = atan(q.y, q.x) / 6.28318 + .5;
  float bend = (noise2(q * 1.7 + 4.) - .5) * .09 * smoothstep(.2, 2., r);
  float spoke = (turn + bend) * 13.;
  float cell = mod(floor(spoke), 13.);
  float extent = 1.4 + 4.6 * hash11(cell + 3.);
  float ray = smoothstep(.055 / max(r, .25), .0, abs(fract(spoke) - .5 - (hash11(cell) - .5) * .5)) * step(r, extent);
  float band = r * cos((fract(spoke) - .5) * .4833) * 1.15 + (hash11(cell + 9.) - .5) * .9;
  float ring = smoothstep(.085, .0, abs(fract(band) - .5)) * step(.56, hash21(vec2(cell, floor(band)))) * step(r, 3.4);
  return max(ray, ring * .8) * step(r, uCrack);
}
`;

const curve = (x: number) => -9.7 - (x / SPAN) ** 2 * 2.3;

function plantWall() {
  const random = randomFrom(33);
  const shards: Shard[] = [];
  for (let i = 0; i < 38; i++) {
    const x = (i / 37) * SPAN * 2 - SPAN;
    const outward = Math.abs(x - CONTACT.x) / SPAN;
    for (let row = 0; row < 3; row++) {
      const front = row === 0;
      shards.push({
        x: x + (random() - 0.5) * 0.45,
        z: curve(x) + (front ? 0.85 : -row * 0.42) + (random() - 0.5) * 0.35,
        height: front ? 0.6 + random() * 1.3 : 4 + random() * 2.2 + Math.cos(outward * 1.5) * 1.3,
        width: front ? 0.24 + random() * 0.18 : 0.42 + random() * 0.26,
        leanX: (random() - 0.5) * 0.24 + Math.sign(x) * outward * 0.12,
        leanZ: front ? 0.4 + random() * 0.3 : (random() - 0.5) * 0.12,
        delay: ICE.slam + Math.max(0, 1 - outward) * (ICE.impact - ICE.slam - 0.13) + random() * 0.03 + row * 0.01,
      });
    }
  }
  return shards;
}

function createKey(shared: SharedUniforms, uniforms: Uniforms) {
  const key = new Group();
  const material = createMaterial(shared, {
    uniforms,
    fragment: `
      uniform float uShock;
      varying vec3 vN;
      varying vec3 vP;
      void main() {
        vec3 n = normalize(vN);
        vec3 gold = vec3(.95, .50, .08) * (n.y > .5 ? 2.1 : abs(n.x) > .5 ? .8 : 1.35);
        float gleam = step(.93, fract((vP.x + vP.y) * .16 - uTime * .32));
        gl_FragColor = vec4(gold + gleam * vec3(.9, .7, .4) + uShock * vec3(.7, .75, .85), 1.);
      }
    `,
  });
  const part = (w: number, h: number, x: number, y: number) => {
    const mesh = new Mesh(new BoxGeometry(w, h, 0.28), material);
    mesh.position.set(x, y, 0);
    key.add(mesh);
  };
  part(1, 0.2, -1.2, 0.6);
  part(1, 0.2, -1.2, -0.6);
  part(0.2, 1, -1.8, 0);
  part(0.2, 1, -0.6, 0);
  part(2.1, 0.2, 0.55, 0);
  part(0.2, 0.5, 1.5, -0.35);
  part(0.2, 0.34, 1.08, -0.27);
  return key;
}

const GOLD = new Color("#ffb04a");
const FROST = new Color("#54d8ff");
const HIT = new Color("#e2f8ff");

export function createIceWall(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = {
    uAge: { value: 0 },
    uAfter: { value: -1 },
    uPower: { value: 0 },
    uCrack: { value: 0 },
    uShock: { value: 0 },
    uTyped: { value: 0 },
    uAwake: { value: 0 },
  };
  const wall = createShards(shared, plantWall(), {
    rise: 0.17,
    uniforms,
    head: `${MACHINE_FACE}${CRACKS}`,
    body: `
      vec3 way = normalize(vP - cameraPosition - n * length(vP - cameraPosition) * .035);
      float deep = (${(MACHINE.z + MACHINE_SIZE.z / 2).toFixed(2)} - vP.z) / min(way.z, -.05);
      vec2 seen = (vP.xy + way.xy * deep - ${glslVector(MACHINE)}.xy) / vec2(${(MACHINE_SIZE.x / 2).toFixed(2)}, ${(MACHINE_SIZE.y / 2).toFixed(2)});
      float clear = step(0., deep) * step(max(abs(seen.x), abs(seen.y)), 1.);
      color = mix(color, color * .38 + machineFace(seen) * 1.25, clear * (.35 + uAwake * .5));
      vec2 q = vP.xy - ${glslVector(CONTACT)}.xy;
      color += cracks(q) * mix(vec3(.55, .95, 1.1), vec3(2.2, 2.5, 2.7), clamp(uShock * 1.4, 0., 1.));
      color += vec3(.5, 1.5, 1.9) * exp(-dot(q, q) * .3) * uShock * .6;`,
  });
  const machine = createMachine(shared, MACHINE_SIZE, uniforms);
  machine.position.copy(MACHINE);
  const key = createKey(shared, uniforms);
  const chips = createDebris(
    shared,
    CHIPS,
    `uniform float uAfter;
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float t = max(uAfter, 0.);
      float a = s.x * 6.28318;
      vec3 way = normalize(vec3(cos(a) * .9, sin(a) * .75 + .25, .35 + s.y * 1.1));
      p = ${glslVector(CONTACT)} + way * (2.5 + s.z * 11.) * (1. - exp(-t * 1.9)) / 1.9 * 1.6;
      p.y = max(p.y - t * t * (2.2 + s.w * 1.6), ${(DAIS_TOP + 0.06).toFixed(2)});
      size = vec3(.07 + s.w * .10, .16 + s.z * .34, .07 + s.y * .08) * step(0., uAfter) * smoothstep(2.6 + s.w, 1.7 + s.w, t);
      spin = vec2(s.w * 9. + (s.y - .5) * 20. * (1. - exp(-t * 1.5)), a + t * 2. * exp(-t));
    }`,
    `void main() {
      vec3 n = normalize(vN);
      gl_FragColor = vec4(shade(vec3(.30, .72, .92), n, vP) + vec3(.05, .28, .38) + step(.8, vPick) * vec3(.5, .8, .9), 1.);
    }`,
    uniforms,
  );
  group.add(
    machine,
    wall.mesh,
    key,
    chips,
    createSnow(shared, 320, uniforms),
    createParticles(
      shared,
      620,
      `uniform float uAfter;
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float x = (s.x - .5) * ${(SPAN * 2).toFixed(1)};
        float birth = ${ICE.slam.toFixed(2)} + max(0., 1. - abs(x - ${CONTACT.x.toFixed(2)}) / ${SPAN.toFixed(1)}) * ${(ICE.impact - ICE.slam - 0.1).toFixed(2)};
        float t = uAge - birth;
        float life = t / (.5 + s.w * 1.3);
        if (t < 0.) { color = vec4(0.); return; }
        float wall = -9.7 - pow(x / ${SPAN.toFixed(1)}, 2.) * 2.3;
        if (life < 1.) {
          p = vec3(x + (s.z - .5) * 2. * life, ${DAIS_TOP.toFixed(2)} + (1.5 + s.y * 6.) * t * exp(-t * 1.2), wall + .8 + s.z * 3.4 * (1. - exp(-t * 2.)));
          p.y = max(p.y - t * t * 1.5, ${DAIS_TOP.toFixed(2)});
          size = .11 * (1. - life * .5);
          color = vec4(vec3(.7, 1.25, 1.5), (1. - life) * uPower);
          return;
        }
        float drift = fract(s.y + uTime * (.10 + s.w * .10));
        p = vec3(x + sin(drift * 6. + s.w * 9.) * .4, .5 + s.w * 4.5 * (1. - drift), wall + .9 + drift * mix(4., 1., s.z));
        size = .065;
        color = vec4(vec3(.5, .95, 1.2), sin(drift * 3.14159) * .5 * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: ICE.duration,
    stillAge: 4.2,
    update(age, power, out) {
      const after = age - ICE.impact - ICE.freeze;
      const struck = age >= ICE.impact;
      const clock = struck ? Math.max(ICE.impact, age - ICE.freeze) : age;
      const awake = ramp(age, ICE.wake, ICE.wake + 0.35);
      const shock = struck ? Math.exp(-Math.max(0, after) * 4.5) : 0;
      uniforms.uAge!.value = clock;
      uniforms.uAfter!.value = after;
      uniforms.uPower!.value = power;
      uniforms.uCrack!.value = struck ? 0.7 + 5.4 * (1 - Math.exp(-Math.max(0, after) * 9)) : 0;
      uniforms.uShock!.value = shock;
      uniforms.uAwake!.value = awake;
      uniforms.uTyped!.value = Math.max(0, age - ICE.wake) * 2.6;
      wall.update(clock, power);
      machine.scale.setScalar(Math.max(0.001, overshoot((age - 0.05) / 0.4) * power));
      chips.visible = after > 0 && after < 3.6;

      const reach = clamp01(age / ICE.impact);
      const back = after > 0 ? 1 - Math.exp(-after * 2.1) : 0;
      if (struck) {
        key.position.lerpVectors(CONTACT, KEY_REST, back);
        key.position.y += Math.sin(back * Math.PI) * 1.5 + Math.sin(age * 1.7) * 0.1 * back;
        key.rotation.set(-0.9 * Math.sin(back * Math.PI), 0.75 - back * 0.55, Math.PI * 4 * back + 0.1);
      } else {
        key.position.lerpVectors(KEY_START, CONTACT, 0.42 * reach + 0.58 * reach ** 3);
        key.position.y += Math.sin(reach * Math.PI) * 0.35;
        key.rotation.set(0, 0.75, -0.12 * (1 - reach));
      }
      key.scale.setScalar(Math.max(0.001, overshoot(age / 0.35) * power * (0.86 - back * 0.16)));
      if (struck && after <= 0) key.scale.x *= 0.82;

      out.shockPos.copy(struck ? CONTACT : key.position);
      out.mood.set("#19759f");
      out.wind = 0.4;
      out.cast = ramp(age, 0.25, 0.7) * (1 - ramp(age, ICE.slam - 0.06, ICE.slam));
      out.thrust = ramp(age, ICE.slam - 0.06, ICE.slam) * (1 - ramp(age, 2.1, 2.9));
      out.frost = ramp(clock, ICE.slam, ICE.impact + 0.5) * 10.5 * power;

      if (!struck) {
        const slam = ramp(age, ICE.slam, ICE.slam + 0.08);
        out.lightPos.copy(key.position);
        out.lightPos.z += 0.8;
        out.lightColor.copy(GOLD).lerp(FROST, slam);
        out.lightPower = 3.2 + slam * 3;
        out.dim = ramp(age, 0.1, 0.8) * 0.5;
        out.push = reach * 0.9;
        out.zoom = reach * 0.04;
        out.shake = slam * 0.4;
        out.brace = Math.exp(-Math.abs(age - ICE.slam) * 9) * 0.8;
        return;
      }

      out.lightPos.set(FOCUS.x + 0.4, 3, CONTACT.z + 3.4);
      out.lightColor.copy(HIT).lerp(FROST, ramp(after, 0, 0.6));
      out.lightPower = 5 + shock * 7 + awake * 0.6;
      out.flash = after > 0 ? shock * 0.16 : 0.5;
      if (after <= 0) {
        out.push = 0.9;
        out.zoom = 0.04;
        out.pace = 0;
        out.shockRadius = 0.06;
        out.shockPower = 0.8;
        return;
      }
      out.shake = 0.75 * Math.exp(-after * 5);
      out.push = -0.8 * Math.exp(-after * 2.6);
      out.zoom = -0.045 * Math.exp(-after * 3);
      out.roll = -0.03 * Math.exp(-after * 3.4) * Math.cos(after * 16);
      out.shockRadius = after * 1.3;
      out.shockPower = Math.exp(-after * 3.4);
      out.quakeRadius = 26 * (1 - Math.exp(-after * 1.8));
      out.quakePower = 1.1 * Math.exp(-after * 1.5);
      out.pace = 0.4 + 0.6 * ramp(after, 0.2, 0.9);
    },
  };
}
