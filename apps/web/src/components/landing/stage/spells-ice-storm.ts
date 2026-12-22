import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";

import {
  clamp01,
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

const FUNNEL = `
float funnelRadius(float v) { return .42 + 4.3 * pow(v, 1.75) + .25 * sin(v * 9. - uTime * 3.); }
vec2 funnelCenter(float v) {
  return vec2(sin(uTime * 1.1 + v * 3.4) * .9 * v + sin(uTime * .5) * 1.1 * (1. - v), cos(uTime * .9 + v * 2.7) * .8 * v);
}
`;

export function createTornado(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const funnel = new CylinderGeometry(1, 1, 1, 48, 42, true).translate(0, 0.5, 0);
  [1, 0.72, 1.32].forEach((scale, layer) => {
    const mesh = new Mesh(
      funnel,
      createMaterial(shared, {
        blend: "alpha",
        uniforms: { ...uniforms, uScale: { value: scale }, uLayer: { value: layer } },
        vertex: `
          uniform float uAge;
          uniform float uPower;
          uniform float uScale;
          varying vec3 vP;
          varying vec2 vUv;
          varying float vFacing;
          ${FUNNEL}
          void main() {
            vUv = uv;
            float v = position.y;
            float grow = smoothstep(0., 1.5, uAge) * mix(.4, 1., uPower);
            vec2 center = funnelCenter(v);
            float r = funnelRadius(v) * uScale * mix(.2, 1., grow);
            vec3 p = vec3(center.x + position.x * r, ${DAIS_TOP} + v * 13.5 * grow, -12. + center.y + position.z * r);
            vP = p;
            vec3 n = normalize(vec3(position.x, 0., position.z));
            vFacing = abs(dot(n, normalize(cameraPosition - p)));
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          }
        `,
        fragment: `
          uniform float uAge;
          uniform float uPower;
          uniform float uLayer;
          varying vec3 vP;
          varying vec2 vUv;
          varying float vFacing;
          void main() {
            float turns = vUv.x * 6.;
            float speed = uTime * (2.7 - uLayer * .5);
            float a = noise2(vec2(mod(turns + speed + vUv.y * 5., 6.) * 1.0, vUv.y * 15. - uTime * 1.4 + uLayer * 7.));
            float b = noise2(vec2(mod(turns * 2. + speed * 1.7 + vUv.y * 9., 12.), vUv.y * 34. - uTime * 2.));
            float n = a * .65 + b * .35;
            float shadow = smoothstep(.0, .75, vFacing);
            vec3 color = mix(vec3(.10, .07, .24), vec3(.42, .33, .92), smoothstep(.34, .68, n));
            color = mix(color, vec3(.16, .66, .98), smoothstep(.66, .82, n) * (1. - uLayer * .2));
            color *= mix(1.45, .7, shadow);
            color += uLightColor * .035 * (1. - vUv.y);
            float edge = smoothstep(0., .04, vUv.y) * smoothstep(1., .62, vUv.y);
            float alpha = smoothstep(.36 + uLayer * .07, .60, n) * edge * mix(.92, .55, vUv.y);
            gl_FragColor = vec4(color, alpha * uPower * smoothstep(0., .5, uAge));
          }
        `,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = layer === 1 ? 1 : 2 + layer;
    group.add(mesh);
  });

  const bars = new InstancedBufferGeometry();
  const box = new BoxGeometry(1, 0.13, 0.07);
  bars.setIndex(box.getIndex());
  bars.setAttribute("position", box.getAttribute("position"));
  bars.setAttribute("normal", box.getAttribute("normal"));
  const count = 380;
  const random = randomFrom(5);
  bars.setAttribute("seed", new InstancedBufferAttribute(new Float32Array(count * 4).map(() => random()), 4));
  bars.instanceCount = count;
  const debris = new Mesh(
    bars,
    createMaterial(shared, {
      uniforms,
      vertex: `
        attribute vec4 seed;
        uniform float uAge;
        uniform float uPower;
        varying vec3 vP;
        varying vec3 vN;
        varying float vPick;
        ${FUNNEL}
        void main() {
          float life = fract(seed.y + uAge * (.055 + seed.z * .06));
          float v = pow(life, .85);
          float angle = -(seed.x * 6.283 + uAge * (3.4 - v * 1.7) + v * 7.);
          float r = funnelRadius(v) * (1.02 + seed.w * .5) + .35;
          vec2 center = funnelCenter(v);
          float size = smoothstep(0., .08, life) * smoothstep(1., .85, life) * uPower * smoothstep(0., 1.4, uAge);
          vec3 local = position * vec3(.22 + seed.w * seed.w * 1.15, 1., 1.) * size;
          float tilt = (seed.z - .5) * 1.1 + sin(uAge * 2. + seed.x * 20.) * .3;
          local.xy = rot(tilt) * local.xy;
          float facing = angle + 1.5708;
          local.xz = rot(facing) * local.xz;
          vec3 n = normal;
          n.xz = rot(facing) * n.xz;
          vec3 p = vec3(center.x + cos(angle) * r, ${DAIS_TOP} + .2 + v * 12.5, -12. + center.y + sin(angle) * r) + local;
          vP = p;
          vN = n;
          vPick = seed.w * 3.97 + seed.x;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }
      `,
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        varying float vPick;
        void main() {
          float pick = fract(vPick);
          vec3 color = pick < .24 ? vec3(.36, .22, .92) : pick < .42 ? vec3(.02, .56, .76) : pick < .52 ? vec3(.88, .40, .04) : vec3(.62, .60, .74);
          gl_FragColor = vec4(fogged(color * .85 + shade(color, normalize(vN), vP) * .7, vP), 1.);
        }
      `,
    }),
  );
  debris.frustumCulled = false;
  group.add(
    debris,
    createParticles(
      shared,
      620,
      `${FUNNEL}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float ground = step(.55, s.w);
        float life = fract(s.y + uAge * (.18 + s.z * .3));
        float angle = -(s.x * 6.283 + uAge * (4. + s.z * 2.5));
        float v = life * .95;
        float r = mix(funnelRadius(v) * (1. + s.z * .45), mix(7.5, .7, life * life), ground);
        vec2 center = funnelCenter(mix(v, 0., ground));
        p = vec3(center.x + cos(angle) * r, .4 + mix(v * 13., pow(life, 4.) * 1.6 + s.z * .4, ground), -12. + center.y + sin(angle) * r);
        size = .07;
        float fade = sin(life * 3.14159) * uPower;
        color = vec4(mix(vec3(.45, .36, 1.), vec3(.4, 1., 1.25), s.z), fade * .9);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: 7,
    stillAge: 3.4,
    update(age, power, out) {
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      const flicker = Math.sin(age * 23) * Math.sin(age * 7.3) > 0.82 ? 2.2 : 1;
      out.lightPos.set(FOCUS.x, 3.4, FOCUS.z + 1.5);
      out.lightColor.set("#8f7bff");
      out.lightPower = 9 * flicker * ramp(age, 0, 1);
      out.mood.set("#5a46c4");
      out.wind = 2.1 * ramp(age, 0, 1.2);
      out.shake = 0.035;
      out.cast = 1 - ramp(age, 1.4, 2);
    },
  };
}

const ICE_FRAGMENT = `
varying vec3 vP;
varying float vHeight;
varying float vSeed;
${FACE_NORMAL}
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
  gl_FragColor = vec4(fogged(color, vP), 1.);
}
`;

interface Shard {
  readonly x: number;
  readonly z: number;
  readonly height: number;
  readonly width: number;
  readonly leanX: number;
  readonly leanZ: number;
  readonly delay: number;
}

function createShards(shared: SharedUniforms, shards: readonly Shard[]) {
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
      fragment: ICE_FRAGMENT,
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
        const grown = age <= shard.delay ? 0 : overshoot((age - shard.delay) / 0.42) * power;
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

function createSnow(shared: SharedUniforms, count: number, uniforms: Uniforms) {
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

export function createIceWall(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const random = randomFrom(33);
  const shards: Shard[] = [];
  for (let i = 0; i < 34; i++) {
    const t = i / 33;
    const x = -8.4 + t * 16.8;
    for (let row = 0; row < 3; row++) {
      const front = row === 0;
      shards.push({
        x: x + (random() - 0.5) * 0.5,
        z: FOCUS.z + Math.cos((x / 8.4) * 1.2) * 1.5 - 0.7 + (front ? 0.75 : -row * 0.4) + (random() - 0.5) * 0.35,
        height: front ? 0.7 + random() * 1.3 : 3.1 + random() * 2.1 + Math.cos((x / 8.4) * 1.4) * 1.1,
        width: front ? 0.24 + random() * 0.16 : 0.4 + random() * 0.26,
        leanX: (random() - 0.5) * 0.24,
        leanZ: front ? 0.4 + random() * 0.3 : (random() - 0.5) * 0.12,
        delay: t * 0.95 + random() * 0.12 + row * 0.05,
      });
    }
  }
  const crystals = createShards(shared, shards);
  const key = new Group();
  const keyMaterial = createMaterial(shared, {
    fragment: `
      varying vec3 vN;
      void main() {
        vec3 n = normalize(vN);
        gl_FragColor = vec4(vec3(.95, .50, .08) * (n.y > .5 ? 2.1 : n.x > .5 ? .8 : 1.35), 1.);
      }
    `,
  });
  const part = (w: number, h: number, x: number, y: number) => {
    const mesh = new Mesh(new BoxGeometry(w, h, 0.2), keyMaterial);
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
  group.add(
    crystals.mesh,
    key,
    createSnow(shared, 320, uniforms),
    createParticles(
      shared,
      420,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float life = fract(s.y + uTime * (.12 + s.w * .12));
        float x = (s.x - .5) * 17.;
        float wall = -12. + cos(x / 8.4 * 1.2) * 1.5 + .4;
        float spill = step(.5, s.z);
        p = vec3(x + sin(life * 6. + s.w * 9.) * .4, mix(.5 + life * .5, .5 + s.w * 4.5 * (1. - life), spill), wall + life * mix(5., 1., spill));
        size = .07;
        color = vec4(vec3(.5, .95, 1.2), sin(life * 3.14159) * .65 * uPower * smoothstep(s.x - .1, s.x + .1, uAge * .95));
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: 6,
    stillAge: 2.6,
    update(age, power, out) {
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      crystals.update(age, power);
      const push = age % 3.2;
      const reach = push < 0.9 ? ramp(push, 0, 0.9) : 1 - ramp(push, 0.9, 2.2) * 0.75;
      key.position.set(0.7, 2.6 + Math.sin(age * 2) * 0.12, FOCUS.z + 7.2 - reach * 4.1);
      key.rotation.set(0, 0.12 + (push > 0.9 ? Math.sin((push - 0.9) * 16) * Math.exp(-(push - 0.9) * 4) * 0.3 : 0), 0.08);
      key.scale.setScalar(Math.max(0.001, overshoot((age - 0.9) / 0.5) * power * (age > 0.9 ? 1 : 0)));
      const hit = age > 2 ? Math.exp(-Math.max(0, push - 0.85) * 7) * (push > 0.85 ? 1 : 0) : 0;
      out.lightPos.set(FOCUS.x - 7 + clamp01(age / 1.1) * 7, 2.8, FOCUS.z + 3.4);
      out.lightColor.set("#54d8ff");
      out.lightPower = 5 + hit * 8;
      out.mood.set("#19759f");
      out.frost = ramp(age, 0.1, 1.5) * 10.5 * power;
      out.shake = 0.12 * (1 - ramp(age, 0.8, 1.3)) + hit * 0.05;
      out.cast = 1 - ramp(age, 1.1, 1.7);
      out.wind = 0.4;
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
