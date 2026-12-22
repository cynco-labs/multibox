import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";

import {
  createGroundDecal,
  createMaterial,
  createParticles,
  DAIS_TOP,
  FOCUS,
  overshoot,
  ramp,
  randomFrom,
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";
import { FACE_NORMAL } from "./world";

interface IceLook {
  readonly rise: number;
  readonly head: string;
  readonly body: string;
  readonly uniforms: Uniforms;
}

const PLAIN_ICE: IceLook = { rise: 0.42, head: "", body: "", uniforms: {} };

const iceFragment = ({ head, body }: IceLook) => `
varying vec3 vP;
varying float vHeight;
varying float vSeed;
${FACE_NORMAL}
${head}
void main() {
  vec3 view = normalize(cameraPosition - vP);
  vec3 n = faceNormal(vP);
  float fresnel = pow(1. - max(dot(n, view), 0.), 2.);
  float vein = abs(noise3(vP * vec3(1.6, .8, 1.6) + vSeed * 9.) - .5);
  vec3 body = mix(vec3(.03, .14, .32), vec3(.20, .56, .76), smoothstep(.1, 1., vHeight) * .8 + n.y * .25);
  vec3 color = shade(body, n, vP);
  color += vec3(.06, .50, .80) * fresnel * .8;
  color += vec3(.10, .60, .85) * smoothstep(.03, .0, vein) * .5;
  color += vec3(.03, .20, .34) * (1. - vHeight);
  float glint = step(.985, noise3(floor(vP * 9.) + floor(uTime * 3.) * .37));
  color += glint * vec3(1.2, 1.7, 2.);
  ${body}
  gl_FragColor = vec4(fogged(color, vP), 1.);
}
`;

export interface Shard {
  readonly x: number;
  readonly z: number;
  readonly height: number;
  readonly width: number;
  readonly leanX: number;
  readonly leanZ: number;
  readonly delay: number;
}

export function createShards(shared: SharedUniforms, shards: readonly Shard[], look = PLAIN_ICE) {
  const geometry = new CylinderGeometry(0.62, 1, 0.74, 6, 1).translate(0, 0.37, 0).toNonIndexed();
  const tip = new ConeGeometry(0.62, 0.26, 6, 1).translate(0, 0.87, 0).toNonIndexed();
  const positions = new Float32Array([
    ...geometry.getAttribute("position").array,
    ...tip.getAttribute("position").array,
  ]);
  const crystal = new BufferGeometry();
  crystal.setAttribute("position", new BufferAttribute(positions, 3));
  const mesh = new InstancedMesh(
    crystal,
    createMaterial(shared, {
      vertex: `
        varying vec3 vP;
        varying float vHeight;
        varying float vSeed;
        void main() {
          vHeight = position.y;
          vSeed = hash21(instanceMatrix[3].xz);
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.);
          vP = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      uniforms: look.uniforms,
      fragment: iceFragment(look),
    }),
    shards.length,
  );
  mesh.frustumCulled = false;
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const lean = new Vector3();
  const position = new Vector3();
  const scale = new Vector3();
  return {
    mesh,
    update(age: number, power: number) {
      shards.forEach((shard, i) => {
        const grown = age <= shard.delay ? 0 : overshoot((age - shard.delay) / look.rise) * power;
        lean.set(shard.leanX, 1, shard.leanZ).normalize();
        quaternion.setFromUnitVectors(up, lean);
        position.set(shard.x, DAIS_TOP - 0.2, shard.z);
        scale.set(shard.width * Math.min(1, grown * 1.4), Math.max(0.0001, shard.height * grown), shard.width * Math.min(1, grown * 1.4));
        matrix.compose(position, quaternion, scale);
        mesh.setMatrixAt(i, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function createSnow(shared: SharedUniforms, count: number, uniforms: Uniforms) {
  return createParticles(
    shared,
    count,
    `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
      float slow = uAge < 1. ? uAge * 2.2 : 2.2 + (uAge - 1.) * .16;
      float y = 1. - fract(s.y + slow * (.10 + s.w * .10));
      p = vec3((s.x - .5) * 26. + sin(slow * 2. + s.z * 20.) * .7, y * 9., -12. + (s.z - .5) * 24.);
      size = s.w > .85 ? .10 : .055;
      color = vec4(vec3(.75, 1.05, 1.3), uPower * smoothstep(0., .12, y) * (.45 + .5 * s.w));
    }`,
    uniforms,
  );
}

export function createColdSnap(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const random = randomFrom(21);
  const shards: Shard[] = [];
  for (let i = 0; i < 46; i++) {
    const angle = i * 2.39996;
    const radius = 1.7 + Math.sqrt(i / 46) * 5.4;
    shards.push({
      x: Math.cos(angle) * radius,
      z: FOCUS.z + Math.sin(angle) * radius,
      height: Math.max(0.6, 3.9 - radius * 0.42 + (random() - 0.4) * 1.7),
      width: 0.22 + random() * 0.32,
      leanX: Math.cos(angle) * (0.25 + random() * 0.35),
      leanZ: Math.sin(angle) * (0.25 + random() * 0.35),
      delay: 0.12 + (radius - 1.7) * 0.1 + random() * 0.08,
    });
  }
  const crystals = createShards(shared, shards);
  const core = new Mesh(
    new BoxGeometry(1.25, 1.25, 1.25),
    createMaterial(shared, {
      uniforms,
      fragment: `
        uniform float uAge;
        varying vec3 vP;
        varying vec3 vN;
        varying vec2 vUv;
        void main() {
          vec3 n = normalize(vN);
          float tone = n.y > .55 ? 1.9 : n.x > 0. ? .7 : 1.15;
          vec2 e = min(vUv, 1. - vUv);
          float lines = step(.62, fract(vUv.y * 5.)) * step(.16, vUv.x) * step(vUv.x, .35 + .5 * hash11(floor(vUv.y * 5.)));
          vec3 color = vec3(.02, .50, .72) * tone + step(min(e.x, e.y), .07) * vec3(.1, .9, 1.1) + lines * vec3(.5, 1.2, 1.4) * step(n.y, .5);
          gl_FragColor = vec4(color, 1.);
        }
      `,
    }),
  );
  const shell = new Mesh(
    new IcosahedronGeometry(1.9, 0).scale(0.95, 1.25, 0.95),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uPower;
        varying vec3 vP;
        ${FACE_NORMAL}
        void main() {
          vec3 n = faceNormal(vP);
          float f = pow(1. - max(dot(n, normalize(cameraPosition - vP)), 0.), 1.6);
          gl_FragColor = vec4(vec3(.12, .62, .85) * (.22 + f * 1.3), uPower * .9);
        }
      `,
    }),
  );
  const ring = createGroundDecal(
    shared,
    26,
    `uniform float uAge;
     uniform float uPower;
     varying vec2 vUv;
     void main() {
       float r = length(vUv - .5) * 26.;
       float front = uAge * 15.;
       float wave = smoothstep(1.4, 0., abs(r - front)) * smoothstep(13., 6., r);
       gl_FragColor = vec4(vec3(.35, 1.1, 1.4), wave * uPower);
     }`,
    uniforms,
  );
  group.add(crystals.mesh, core, shell, ring, createSnow(shared, 520, uniforms));
  return {
    group,
    duration: 5.5,
    stillAge: 2.6,
    update(age, power, out) {
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power * ramp(age, 0, 0.3);
      crystals.update(age, power);
      const appear = overshoot(age / 0.5) * power;
      core.scale.setScalar(Math.max(0.001, appear));
      core.position.set(FOCUS.x, 2.5 + Math.sin(age * 0.8) * 0.06, FOCUS.z);
      core.rotation.set(0.32, 0.6 + Math.min(age, 0.8) * 4, 0);
      shell.position.copy(core.position);
      shell.scale.setScalar(Math.max(0.001, age > 0.35 ? overshoot((age - 0.35) / 0.35) * power : 0.001));
      out.lightPos.set(FOCUS.x, 2.6, FOCUS.z + 2.2);
      out.lightColor.set("#4fdcff");
      out.lightPower = 5.4 + 16 * Math.exp(-age * 5);
      out.mood.set("#1c86b8");
      out.frost = ramp(age, 0, 1.1) * 13 * power;
      out.flash = 0.35 * Math.exp(-age * 9);
      out.shake = 0.22 * Math.exp(-age * 6);
      out.cast = 1 - ramp(age, 0.7, 1.3);
      out.wind = -0.2;
    },
  };
}

export function createGhostWalk(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const veil = createMaterial(shared, {
    uniforms,
    blend: "alpha",
    fragment: `
      uniform float uPower;
      varying vec3 vP;
      varying vec2 vUv;
      void main() {
        float n = fbm(vec2(vP.x * .28 + uTime * .22, vP.y * .7 - uTime * .12 + vP.z * .6));
        float edge = smoothstep(0., .2, vUv.x) * smoothstep(1., .8, vUv.x) * smoothstep(1., .1, vUv.y);
        gl_FragColor = vec4(mix(vec3(.10, .24, .42), vec3(.35, .85, 1.), smoothstep(.55, .8, n)), smoothstep(.42, .8, n) * edge * uPower * .75);
      }
    `,
  });
  for (const [z, height] of [[-1.5, 3], [-6, 4.5], [-11, 6]] as const) {
    const mesh = new Mesh(new PlaneGeometry(34, height), veil);
    mesh.position.set(0, height * 0.45, z);
    group.add(mesh);
  }
  group.add(
    createParticles(
      shared,
      420,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float life = fract(s.y + uAge * (.12 + s.w * .18));
        float angle = s.x * 6.283 + life * 2.4;
        float r = .5 + s.z * .7 + life * 2.6;
        p = vec3(cos(angle) * r, .6 + s.w * 2.3 + life * 1.6, 2. + sin(angle) * r - life * 6.);
        size = .05;
        color = vec4(mix(vec3(.3, 1., 1.3), vec3(.6, .5, 1.4), s.z), sin(life * 3.14159) * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: 6,
    stillAge: 2,
    update(age, power, out) {
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power * ramp(age, 0, 1);
      out.ghost = ramp(age, 0, 0.8) * power;
      out.lightPos.set(0, 1.8, 0.4);
      out.lightColor.set("#3fd0ee");
      out.lightPower = 3.4;
      out.mood.set("#1a4f7a");
      out.wind = 0.5;
      out.cast = 0.6 * (1 - ramp(age, 0.5, 1));
    },
  };
}

class Bolts {
  readonly mesh: Mesh;
  private readonly positions: Float32Array;
  private readonly attribute: BufferAttribute;
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private readonly current = new Vector3();
  private readonly previous = new Vector3();

  constructor(
    shared: SharedUniforms,
    private readonly count: number,
    private readonly segments: number,
    uniforms: Uniforms,
  ) {
    this.positions = new Float32Array(count * segments * 18);
    this.attribute = new BufferAttribute(this.positions, 3);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", this.attribute);
    this.mesh = new Mesh(
      geometry,
      createMaterial(shared, {
        blend: "add",
        uniforms,
        fragment: `
          uniform float uPower;
          varying vec3 vP;
          void main() { gl_FragColor = vec4(vec3(1.1, .7, 2.9), uPower); }
        `,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  strike(seed: number, place: (index: number, random: () => number, from: Vector3, to: Vector3) => boolean) {
    this.positions.fill(0);
    let offset = 0;
    for (let i = 0; i < this.count; i++) {
      const random = randomFrom(Math.floor(seed) * 97 + i * 13);
      if (!place(i, random, this.from, this.to)) continue;
      this.previous.copy(this.from);
      const spread = this.from.distanceTo(this.to) * 0.11;
      for (let j = 1; j <= this.segments; j++) {
        const t = j / this.segments;
        const loose = Math.sin(t * Math.PI) * spread * 2;
        this.current.lerpVectors(this.from, this.to, t);
        this.current.x += (random() - 0.5) * loose;
        this.current.y += (random() - 0.5) * loose;
        this.current.z += (random() - 0.5) * loose;
        const a = this.previous;
        const b = this.current;
        const w = 0.05;
        this.positions.set(
          [a.x - w, a.y, a.z, a.x + w, a.y + w, a.z, b.x - w, b.y, b.z, b.x - w, b.y, b.z, a.x + w, a.y + w, a.z, b.x + w, b.y + w, b.z],
          offset,
        );
        offset += 18;
        this.previous.copy(this.current);
      }
    }
    this.attribute.needsUpdate = true;
  }
}

export function createEmp(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const cycle = 4.6;
  const burst = 2.7;
  const center = new Vector3(FOCUS.x, 4.6, FOCUS.z);
  const orb = new Mesh(
    new SphereGeometry(1, 32, 24),
    createMaterial(shared, {
      uniforms,
      fragment: `
        uniform float uAge;
        varying vec3 vP;
        varying vec3 vN;
        void main() {
          vec3 n = normalize(vN);
          float f = 1. - max(dot(n, normalize(cameraPosition - vP)), 0.);
          float swirl = fbm3(n * 2.6 + vec3(0., uTime * 1.6, uTime * .7));
          float cracks = smoothstep(.09, .0, abs(swirl - .5));
          vec3 color = mix(vec3(.02, .01, .06), vec3(.30, .16, .85), smoothstep(.35, .7, swirl) * .6);
          color += cracks * vec3(1.3, .9, 2.9) + pow(f, 2.5) * vec3(1.2, .8, 2.8);
          gl_FragColor = vec4(color, 1.);
        }
      `,
    }),
  );
  orb.position.copy(center);
  const bolts = new Bolts(shared, 9, 10, uniforms);
  const ring = createGroundDecal(
    shared,
    44,
    `uniform float uAge;
     uniform float uPower;
     varying vec2 vUv;
     void main() {
       vec2 q = (vUv - .5) * 44.;
       float r = length(q);
       float t = mod(uAge, ${cycle.toFixed(2)}) - ${burst.toFixed(2)};
       float front = max(t, 0.) * 26.;
       float wave = smoothstep(2.6, 0., abs(r - front)) * step(0., t) * exp(-t * 2.2);
       float pull = step(t, 0.) * smoothstep(.12, 0., abs(fract(r * .28 + uAge * 1.1) - .5) - .02) * smoothstep(8.6, 1., r) * smoothstep(-2.6, 0., t);
       float crackle = step(.62, noise2(q * 2.4 + floor(uTime * 14.)));
       gl_FragColor = vec4(vec3(.75, .5, 2.2), (wave * (.7 + crackle) + pull * .5) * uPower);
     }`,
    uniforms,
  );
  group.add(
    orb,
    bolts.mesh,
    ring,
    createParticles(
      shared,
      620,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = mod(uAge, ${cycle.toFixed(2)}) - ${burst.toFixed(2)};
        float a = s.x * 6.283, e = (s.y - .35) * 2.4;
        vec3 dir = normalize(vec3(cos(a), e, sin(a)));
        float life = fract(s.z + uAge * .75);
        float inward = mix(9., .8, life * life);
        float outward = 1. + max(t, 0.) * (9. + s.w * 16.) * exp(-max(t, 0.) * .7);
        float gone = step(0., t);
        vec3 swirl = dir;
        swirl.xz = rot(life * 2. * (1. - gone)) * swirl.xz;
        p = vec3(0., 4.6, -12.) + swirl * mix(inward, outward, gone);
        p.y = max(p.y, .4);
        size = .07;
        float fade = mix(life * smoothstep(-2.6, -1., t), exp(-max(t, 0.) * 2.6), gone);
        color = vec4(mix(vec3(.7, .45, 1.9), vec3(1.1, 1., 2.2), s.w), fade * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: 5.2,
    stillAge: 2.2,
    update(age, power, out) {
      const t = age % cycle;
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      const charge = ramp(t, 0, burst);
      const collapse = t > burst - 0.22 ? 1 - ramp(t, burst - 0.22, burst) : 1;
      orb.scale.setScalar(Math.max(0.001, (0.3 + charge * 1.35 + Math.sin(age * 30) * 0.04) * collapse * power));
      bolts.strike(age * 16, (i, random, from, to) => {
        if (t > burst + 0.5 || random() > 0.35 + charge * 0.6) return false;
        const angle = (i / 9) * Math.PI * 2 + random();
        const radius = t > burst ? 9 + random() * 4 : 3 + random() * 5;
        from.copy(center);
        to.set(Math.cos(angle) * radius, 0.4, FOCUS.z + Math.sin(angle) * radius);
        return true;
      });
      const after = t - burst;
      const pop = after > 0 ? Math.exp(-after * 4) : 0;
      out.lightPos.copy(center);
      out.lightColor.set("#8a66ff");
      out.lightPower = 3 + charge * 9 * collapse + pop * 46;
      out.mood.set("#4427a8");
      out.flash = pop * 0.45;
      out.shake = charge * 0.05 * collapse + pop * 0.5;
      out.cast = 1 - ramp(t, 1.5, 2);
      out.wind = t < burst ? charge * -0.9 : 0;
      out.blast = after > 0 ? after * 24 : -100;
      if (after > 0) {
        out.shockPos.copy(center);
        out.shockRadius = after * 1.15;
        out.shockPower = Math.exp(-after * 2.4);
      }
    },
  };
}

export function createAlacrity(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const helix = new Color("#f5b544");
  for (let strand = 0; strand < 3; strand++) {
    const ribbon = new Mesh(
      new PlaneGeometry(1, 1, 90, 1),
      createMaterial(shared, {
        blend: "add",
        uniforms: { ...uniforms, uStrand: { value: strand }, uTint: { value: helix } },
        vertex: `
          uniform float uStrand;
          uniform float uPower;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            float a = uv.x * 11. - uTime * 7. + uStrand * 2.094;
            float r = 1.15 + .5 * sin(uv.x * 3.14159);
            vec3 p = vec3(cos(a) * r, .4 + uv.x * 3.3 + position.y * .10, 2. + sin(a) * r);
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          }
        `,
        fragment: `
          uniform float uStrand;
          uniform float uPower;
          varying vec2 vUv;
          void main() {
            float dash = step(.32, fract(vUv.x * 5. - uTime * 2.4 + uStrand * .33));
            vec3 color = mix(vec3(1.9, .75, .06), vec3(.62, .34, 1.9), step(1.5, uStrand));
            gl_FragColor = vec4(color, dash * sin(vUv.x * 3.14159) * uPower);
          }
        `,
      }),
    );
    ribbon.frustumCulled = false;
    group.add(ribbon);
  }
  group.add(
    createParticles(
      shared,
      460,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float life = fract(s.y + uAge * (.7 + s.w * 1.1));
        float a = s.x * 6.283;
        float r = 1.4 + s.z * 5.5;
        p = vec3(cos(a) * r, .5 + s.w * 4.2, mix(9., -24., life) + sin(a));
        size = .03 + .03 * s.z;
        color = vec4(mix(vec3(1.9, .75, .08), vec3(.62, .36, 1.9), step(.62, s.z)), sin(life * 3.14159) * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: 5,
    stillAge: 1.6,
    update(age, power, out) {
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power * ramp(age, 0, 0.35);
      out.lightPos.set(0, 2.4, 1.2);
      out.lightColor.set("#ffb13b");
      out.lightPower = 5.5 + Math.sin(age * 18) * 0.7;
      out.mood.set("#7a4a8a");
      out.wind = 1.1;
      out.cast = 1 - ramp(age, 0.7, 1.1);
      out.flash = 0.18 * Math.exp(-age * 8);
    },
  };
}
