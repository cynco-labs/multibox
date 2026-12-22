import {
  BackSide,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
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
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";
import { FACE_NORMAL } from "./world";

const FIRE = `
vec3 fire(float heat) {
  vec3 color = mix(vec3(.22, .012, .012), vec3(1.35, .15, .015), smoothstep(.15, .5, heat));
  color = mix(color, vec3(2.5, .68, .06), smoothstep(.45, .75, heat));
  return mix(color, vec3(3.1, 1.75, .62), smoothstep(.78, 1., heat));
}
`;

const METEOR_CYCLE = 5.6;
const METEOR_HIT = 1.25;
const METEOR_STOP = 4;
const SKY_START = new Vector3(15, 25, -36);
const HIT_POINT = new Vector3(3.6, 2.15, -15.5);
const ROLL_END = new Vector3(-6.0, 2.05, -7.4);

const glslVector = (v: Vector3) => `vec3(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;

const METEOR_PATH = `
vec3 meteorAt(float t) {
  float fall = clamp(t / ${METEOR_HIT.toFixed(2)}, 0., 1.);
  float roll = clamp((t - ${METEOR_HIT.toFixed(2)}) / ${(METEOR_STOP - METEOR_HIT).toFixed(2)}, 0., 1.);
  vec3 p = mix(${glslVector(SKY_START)}, ${glslVector(HIT_POINT)}, fall * fall);
  return t < ${METEOR_HIT.toFixed(2)} ? p : mix(${glslVector(HIT_POINT)}, ${glslVector(ROLL_END)}, 1. - pow(1. - roll, 1.5));
}
`;

function meteorAt(t: number, target: Vector3) {
  if (t < METEOR_HIT) {
    const fall = t / METEOR_HIT;
    return target.lerpVectors(SKY_START, HIT_POINT, fall * fall);
  }
  const roll = Math.min(1, (t - METEOR_HIT) / (METEOR_STOP - METEOR_HIT));
  const eased = 1 - (1 - roll) ** 1.5;
  target.lerpVectors(HIT_POINT, ROLL_END, eased);
  target.y += Math.abs(Math.sin(roll * 9)) * 0.5 * (1 - roll);
  return target;
}

export function createMeteor(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const rock = new Mesh(
    new IcosahedronGeometry(1.45, 4),
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vL;
        void main() {
          vec3 dir = normalize(position);
          float bump = fbm3(dir * 2.1) - .5;
          vL = dir;
          vec4 world = modelMatrix * vec4(dir * (1.45 + bump * 1.1), 1.);
          vP = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        varying vec3 vP;
        varying vec3 vL;
        ${FACE_NORMAL}
        ${FIRE}
        void main() {
          float n = fbm3(vL * 3.4 + 2.);
          float cracks = smoothstep(.030, .0, abs(n - .5));
          float cells = smoothstep(.022, .0, abs(fbm3(vL * 5. + 9.) - .52)) * .7;
          vec3 color = shade(vec3(.11, .06, .075), faceNormal(vP), vP) * .4 + vec3(.022, .006, .008);
          float seams = max(cracks, cells * smoothstep(.42, .6, fbm3(vL * 1.7)));
          color += fire(seams * (.82 + .2 * sin(uTime * 7. + n * 30.))) * seams;
          gl_FragColor = vec4(color, 1.);
        }
      `,
    }),
  );
  const flames = new Mesh(
    new CylinderGeometry(0.15, 1.95, 7, 26, 16, true).translate(0, 2.9, 0),
    createMaterial(shared, {
      blend: "add",
      side: BackSide,
      uniforms,
      fragment: `
        uniform float uPower;
        varying vec3 vP;
        varying vec2 vUv;
        ${FIRE}
        void main() {
          float n = noise2(vec2(vUv.x * 14., vUv.y * 6. - uTime * 9.)) * .6 + noise2(vec2(vUv.x * 28., vUv.y * 13. - uTime * 15.)) * .4;
          float heat = n * 1.25 - vUv.y * .95 + .22;
          gl_FragColor = vec4(fire(heat), smoothstep(.16, .42, heat) * uPower * .85);
        }
      `,
    }),
  );
  flames.frustumCulled = false;
  const direction = ROLL_END.clone().sub(HIT_POINT).setY(0);
  const length = direction.length();
  const trail = new Mesh(
    new PlaneGeometry(length + 3, 3.2).rotateX(-Math.PI / 2),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uAge;
        uniform float uPower;
        varying vec3 vP;
        varying vec2 vUv;
        ${FIRE}
        void main() {
          float t = mod(uAge, ${METEOR_CYCLE.toFixed(2)});
          float roll = clamp((t - ${METEOR_HIT.toFixed(2)}) / ${(METEOR_STOP - METEOR_HIT).toFixed(2)}, 0., 1.);
          float front = 1. - pow(1. - roll, 1.5);
          float behind = front - vUv.x + .06;
          float n = fbm(vP.xz * 1.5 + vec2(uTime * .4, -uTime * .8));
          float width = smoothstep(.5, .12, abs(vUv.y - .5) + (n - .5) * .5);
          float life = step(0., behind) * smoothstep(1.3, 0., behind) * step(${METEOR_HIT.toFixed(2)}, t) * smoothstep(${METEOR_CYCLE.toFixed(2)}, ${METEOR_STOP.toFixed(2)}, t);
          float heat = width * (.45 + n * .95) * life;
          gl_FragColor = vec4(fire(heat) * 1.6, smoothstep(.12, .4, heat) * uPower);
        }
      `,
    }),
  );
  trail.position.set((HIT_POINT.x + ROLL_END.x) / 2, DAIS_TOP + 0.07, (HIT_POINT.z + ROLL_END.z) / 2);
  trail.rotation.y = Math.atan2(-direction.z, direction.x);
  const impact = createGroundDecal(
    shared,
    26,
    `uniform float uAge;
     uniform float uPower;
     varying vec2 vUv;
     ${FIRE}
     void main() {
       float r = length(vUv - .5) * 26.;
       float t = mod(uAge, ${METEOR_CYCLE.toFixed(2)});
       float after = t - ${METEOR_HIT.toFixed(2)};
       float wave = smoothstep(1.7, 0., abs(r - max(after, 0.) * 17.)) * step(0., after) * exp(-after * 3.4);
       float warn = step(after, 0.) * smoothstep(.16, .05, abs(r - 2.6 - 1.4 * smoothstep(0., -1.2, after))) * .8;
       gl_FragColor = vec4(fire(.35 + wave * .6 + warn * .35), (wave + warn) * uPower);
     }`,
    uniforms,
  );
  impact.position.set(HIT_POINT.x, DAIS_TOP + 0.06, HIT_POINT.z);
  group.add(
    rock,
    flames,
    trail,
    impact,
    createParticles(
      shared,
      1100,
      `${METEOR_PATH}
      ${FIRE}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float cycle = ${METEOR_CYCLE.toFixed(2)};
        float t = mod(uAge, cycle);
        float birth = s.x * ${METEOR_STOP.toFixed(2)};
        float span = .5 + s.w * 1.1;
        float life = (t - birth) / span;
        float burst = step(s.z, .30);
        life = mix(life, (t - ${METEOR_HIT.toFixed(2)}) / (.6 + s.w * .9), burst);
        if (life < 0. || life > 1.) { color = vec4(0.); return; }
        vec3 origin = mix(meteorAt(birth), ${glslVector(HIT_POINT)}, burst);
        float a = s.y * 6.283;
        vec3 dir = vec3(cos(a), .5 + s.w * 1.3, sin(a));
        float seconds = life * mix(span, .6 + s.w * .9, burst);
        p = origin + dir * mix(.9 + seconds * .9, seconds * (5. + s.w * 5.), burst);
        p.y += mix(seconds * 1.4, -seconds * seconds * 5.5, burst);
        p.y = max(p.y, .42);
        p.xz += (vec2(noise2(p.xz + uTime), noise2(p.zx + uTime)) - .5) * .7;
        size = mix(.17, .05, life) * (.6 + s.w * .7);
        color = vec4(fire(1. - life * .85), (1. - life * life) * uPower);
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      200,
      `${METEOR_PATH}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = mod(uAge, ${METEOR_CYCLE.toFixed(2)});
        float birth = s.x * ${METEOR_STOP.toFixed(2)};
        float life = (t - birth) / (1.1 + s.w);
        if (life < 0. || life > 1.) { color = vec4(0.); return; }
        p = meteorAt(birth) + vec3(s.y - .5, .6 + life * 3.2, s.z - .5) * vec3(1.8 + life * 2., 1., 1.8 + life * 2.);
        size = .22 + life * .5;
        color = vec4(vec3(.10, .075, .12) + uLightColor * .012, (1. - life) * .5 * uPower);
      }`,
      uniforms,
      "alpha",
    ),
  );
  const position = new Vector3();
  const ahead = new Vector3();
  const up = new Vector3(0, 1, 0);
  const axis = new Vector3(-direction.z, 0, direction.x).normalize().negate();
  const spin = new Quaternion();
  return {
    group,
    duration: METEOR_CYCLE,
    stillAge: 2.3,
    update(age, power, out) {
      const t = age % METEOR_CYCLE;
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      meteorAt(t, position);
      meteorAt(Math.max(0, t - 0.05), ahead);
      const after = t - METEOR_HIT;
      const burnOut = 1 - ramp(t, METEOR_STOP - 0.1, METEOR_STOP + 0.5);
      rock.position.copy(position);
      rock.scale.setScalar(Math.max(0.001, burnOut * power * 1.28));
      spin.setFromAxisAngle(axis, 0.16 * (after > 0 ? 9 : 3));
      rock.quaternion.premultiply(spin);
      flames.position.copy(position);
      const back = ahead.sub(position);
      if (after > 0) back.y += 0.12;
      if (back.lengthSq() > 1e-6) flames.quaternion.setFromUnitVectors(up, back.normalize());
      flames.scale.set(burnOut * 1.2, burnOut * (after > 0 ? 0.75 : 1.7), burnOut * 1.2).multiplyScalar(Math.max(0.001, power));
      const hit = after > 0 ? Math.exp(-after * 4.5) : 0;
      const rolling = after > 0 && t < METEOR_STOP ? 1 : 0;
      out.lightPos.copy(position);
      out.lightPos.y += 1.4;
      out.lightColor.set("#ff7a24");
      out.lightPower = (4.6 + hit * 26 + Math.sin(age * 31) * 0.6) * Math.max(burnOut, 0.25);
      out.mood.set("#a8431f");
      out.rift = 0.5 * (1 - ramp(t, 0.6, 1.6));
      out.shake = hit * 0.62 + rolling * 0.07;
      out.flash = hit * 0.3;
      out.cast = 1 - ramp(t, 1.1, 1.7);
      out.blast = after > 0 && after < 1.6 ? after * 17 : -100;
      if (after > 0) {
        out.shockPos.copy(HIT_POINT);
        out.shockRadius = after * 0.8;
        out.shockPower = Math.exp(-after * 3) * 0.7;
      }
    },
  };
}

export function createSunStrike(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const cycle = 4.4;
  const strike = 1.35;
  const timing = `
    uniform float uAge;
    uniform float uPower;
    float beatTime() { return mod(uAge, ${cycle.toFixed(2)}) - ${strike.toFixed(2)}; }
  `;
  [
    { radius: 2.1, inner: 0 },
    { radius: 1.15, inner: 1 },
  ].forEach(({ radius, inner }) => {
    const beam = new Mesh(
      new CylinderGeometry(radius, radius, 60, 28, 1, true).translate(0, 30, 0),
      createMaterial(shared, {
        blend: "add",
        uniforms: { ...uniforms, uInner: { value: inner } },
        fragment: `
          ${timing}
          uniform float uInner;
          varying vec3 vP;
          varying vec3 vN;
          varying vec2 vUv;
          void main() {
            float t = beatTime();
            float facing = abs(dot(normalize(vec3(vN.x, 0., vN.z)), normalize(vec3(cameraPosition.x - vP.x, 0., cameraPosition.z - vP.z))));
            float streak = noise2(vec2(vUv.x * 26., vP.y * .22 + uTime * 9.)) * .7 + noise2(vec2(vUv.x * 60., vP.y * .5 + uTime * 16.)) * .3;
            float on = step(0., t) * exp(-max(t - .35, 0.) * 2.1);
            float hint = step(t, 0.) * smoothstep(-1.2, 0., t) * .16;
            float core = pow(facing, mix(2.2, 1.1, uInner));
            vec3 color = mix(vec3(1.7, .58, .05), vec3(2.6, 1.75, .72), uInner * .85 + streak * .15);
            gl_FragColor = vec4(color, core * (on * mix(streak * .8, .95, uInner * .8) + hint * (1. - uInner)) * uPower * .62);
          }
        `,
      }),
    );
    beam.position.set(FOCUS.x, DAIS_TOP, FOCUS.z);
    beam.frustumCulled = false;
    beam.userData.inner = inner;
    group.add(beam);
  });
  group.add(
    createGroundDecal(
      shared,
      30,
      `${timing}
      varying vec2 vUv;
      ${FIRE}
      void main() {
        vec2 q = (vUv - .5) * 30.;
        float r = length(q);
        float a = atan(q.y, q.x);
        float t = beatTime();
        float arm = smoothstep(-1.35, -.1, t);
        float before = step(t, 0.);
        float aim = smoothstep(.13, .04, abs(r - mix(6.4, 2.2, arm)));
        float inner = smoothstep(.10, .03, abs(r - 2.2));
        float rays = step(.5, fract(a / 6.28318 * 24. + uTime * .2)) * step(2.4, r) * step(r, mix(6.2, 2.4, arm)) * .28;
        float dot0 = smoothstep(.6, .1, r) * arm;
        float mark = (aim + inner * arm + rays + dot0) * before * smoothstep(-1.35, -1.1, t);
        float after = max(t, 0.);
        float wave = smoothstep(1.6, 0., abs(r - after * 16.)) * exp(-after * 2.8) * (1. - before);
        float scorch = smoothstep(3.6, .2, r + noise2(q * 2.) * 1.6) * exp(-after * 1.1) * (1. - before);
        gl_FragColor = vec4(fire(.42 + scorch * .6 + wave * .3), clamp(mark + wave + scorch, 0., 1.) * uPower);
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      760,
      `${timing.replace("uniform float uAge;", "").replace("uniform float uPower;", "")}
      ${FIRE}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = beatTime();
        float a = s.x * 6.283;
        if (t < 0.) {
          float life = fract(s.y + uAge * .8);
          float r = mix(6.5, .5, life);
          p = vec3(cos(a + life) * r, .45 + life * life * (2. + s.w * 5.), -12. + sin(a + life) * r);
          size = .055;
          color = vec4(vec3(2., 1.05, .25), life * smoothstep(-1.35, -.5, t) * uPower * step(s.z, .4));
          return;
        }
        float life = t / (.9 + s.w * 1.9);
        if (life > 1.) { color = vec4(0.); return; }
        float speed = 2.5 + s.z * 9.;
        p = vec3(cos(a) * (.7 + t * speed * .55), .5 + t * (3. + s.w * 9.) - t * t * 3.1, -12. + sin(a) * (.7 + t * speed * .55));
        p.y = max(p.y, .42);
        size = mix(.14, .05, life);
        color = vec4(fire(1. - life * .7), (1. - life) * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: cycle,
    stillAge: strike + 0.22,
    update(age, power, out) {
      const t = (age % cycle) - strike;
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      const width = t < 0 ? 0.55 : overshoot(t / 0.16) * (1 - ramp(t, 0.35, 1.9) * 0.75);
      for (const child of group.children) {
        if (child.userData.inner !== undefined) child.scale.set(Math.max(0.01, width), 1, Math.max(0.01, width));
      }
      const hit = t > 0 ? Math.exp(-t * 2) : 0;
      out.lightPos.set(FOCUS.x, 3.4, FOCUS.z);
      out.lightColor.set("#ffb23a");
      out.lightPower = 2 + ramp(t, -strike, 0) * 3 + hit * 30;
      out.mood.set("#b8701c");
      out.rift = ramp(t, -1.1, 0.1) * (1 - ramp(t, 1.6, 3));
      out.shake = t > 0 ? 0.55 * Math.exp(-t * 3) : 0.03 * ramp(t, -1, 0);
      out.flash = t > 0 ? 0.55 * Math.exp(-t * 7) : 0;
      out.cast = 1 - ramp(t, 0.3, 0.9);
      out.blast = t > 0 && t < 1.8 ? t * 16 : -100;
      if (t > 0) {
        out.shockPos.copy(FOCUS);
        out.shockRadius = t * 0.95;
        out.shockPower = Math.exp(-t * 2.8) * 0.8;
      }
    },
  };
}

const SPIRIT_ANGLES = [-1.45, 1.95, 2.95] as const;

export function createForgeSpirits(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 }, uStrike: { value: 0 } };
  const glow = createMaterial(shared, {
    fragment: `
      varying vec3 vP;
      varying vec3 vN;
      varying vec2 vUv;
      ${FIRE}
      void main() {
        vec3 n = normalize(vN);
        float tone = n.y > .55 ? 1.55 : n.x + n.z > .2 ? 1. : .62;
        float crack = smoothstep(.09, .0, abs(noise2(vUv * 4. + 3.) - .5));
        vec2 e = min(vUv, 1. - vUv);
        vec3 color = vec3(.86, .27, .02) * tone + crack * vec3(1.5, .5, .04) + step(min(e.x, e.y), .06) * vec3(.7, .30, .04);
        gl_FragColor = vec4(color, 1.);
      }
    `,
  });
  const flame = createMaterial(shared, {
    blend: "add",
    fragment: `
      varying vec3 vP;
      varying vec2 vUv;
      ${FIRE}
      void main() {
        float n = noise2(vec2(vUv.x * 9., vUv.y * 4. - uTime * 6.));
        float heat = n * 1.1 - vUv.y * .8 + .45;
        gl_FragColor = vec4(fire(heat), smoothstep(.25, .5, heat));
      }
    `,
  });
  const dark = createMaterial(shared, {
    fragment: `
      varying vec3 vP;
      varying vec3 vN;
      void main() { gl_FragColor = vec4(shade(vec3(.20, .17, .26), normalize(vN), vP) + .02, 1.); }
    `,
  });
  const bright = createMaterial(shared, {
    fragment: `
      varying vec3 vP;
      void main() { gl_FragColor = vec4(3., 2.8, 2.2, 1.); }
    `,
  });

  const spirits = SPIRIT_ANGLES.map((angle, i) => {
    const spirit = new Group();
    const body = new Mesh(new BoxGeometry(0.95, 0.9, 0.95), glow);
    body.position.y = 0.72;
    const tuft = new Mesh(new ConeGeometry(0.46, 1.15, 9, 5, true), flame);
    tuft.position.y = 1.65;
    const face = new Group();
    for (const x of [-0.2, 0.2]) {
      const eye = new Mesh(new BoxGeometry(0.15, 0.2, 0.06), bright);
      eye.position.set(x, 0.8, 0.49);
      face.add(eye);
    }
    for (const x of [-0.27, 0.27]) {
      const foot = new Mesh(new BoxGeometry(0.26, 0.24, 0.34), dark);
      foot.position.set(x, 0.12, 0.04);
      spirit.add(foot);
    }
    const arm = new Group();
    arm.position.set(0.56, 0.92, 0.1);
    const handle = new Mesh(new BoxGeometry(0.12, 1.05, 0.12), dark);
    handle.position.y = 0.42;
    const head = new Mesh(new BoxGeometry(0.4, 0.4, 0.74), dark);
    head.position.y = 0.98;
    arm.add(handle, head);
    spirit.add(body, tuft, face, arm);
    const radius = 3;
    spirit.position.set(FOCUS.x + Math.sin(angle) * radius, DAIS_TOP, FOCUS.z + Math.cos(angle) * radius);
    spirit.rotation.y = -Math.sin(angle) * 0.55;
    group.add(spirit);
    return { spirit, body, arm, offset: i * 0.34 };
  });

  const plinth = new Mesh(new CylinderGeometry(1.35, 1.7, 0.6, 8), dark);
  plinth.position.set(FOCUS.x, DAIS_TOP + 0.3, FOCUS.z);
  const grid = 4;
  const total = grid ** 3;
  const blocks = new InstancedMesh(
    new BoxGeometry(0.42, 0.42, 0.42),
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vN;
        varying float vPick;
        void main() {
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.);
          vP = world.xyz;
          vN = normal;
          vPick = hash31(instanceMatrix[3].xyz * 3.);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        varying float vPick;
        uniform float uStrike;
        void main() {
          vec3 n = normalize(vN);
          float tone = n.y > .55 ? 1.6 : n.x > .3 ? .6 : 1.;
          vec3 color = vPick < .36 ? vec3(.36, .22, .92) : vPick < .7 ? vec3(.01, .56, .78) : vec3(.90, .42, .05);
          gl_FragColor = vec4(color * tone * (1. + uStrike * .7), 1.);
        }
      `,
    }),
    total,
  );
  blocks.position.set(FOCUS.x, DAIS_TOP + 0.62, FOCUS.z);
  blocks.frustumCulled = false;
  group.add(
    plinth,
    blocks,
    createParticles(
      shared,
      420,
      `${FIRE}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float beat = .98;
        float who = floor(s.x * 3.);
        float t = mod(uAge - who * .34 * beat, beat);
        float strike = t - .42;
        float life = strike / (.25 + s.w * .5);
        if (life < 0. || life > 1. || uAge < 1.2) { color = vec4(0.); return; }
        float home = who < .5 ? ${SPIRIT_ANGLES[0].toFixed(2)} : who < 1.5 ? ${SPIRIT_ANGLES[1].toFixed(2)} : ${SPIRIT_ANGLES[2].toFixed(2)};
        float a = home + (s.y - .5) * 2.6;
        vec3 origin = vec3(sin(home) * 1.1, 1.9, -12. + cos(home) * 1.1);
        p = origin + vec3(sin(a), .9 + s.z * 1.6, cos(a)) * strike * (3. + s.w * 5.);
        p.y -= strike * strike * 9.;
        p.y = max(p.y, .42);
        size = .06;
        color = vec4(fire(1. - life * .6), (1. - life) * uPower);
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      200,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float life = fract(s.y + uTime * (.14 + s.w * .2));
        float a = s.x * 6.283;
        p = vec3(cos(a) * (1. + s.z * 5.) + sin(life * 8. + s.x * 9.) * .3, .4 + life * 6., -12. + sin(a) * (1. + s.z * 5.));
        size = .055;
        color = vec4(vec3(2.1, .85, .16), sin(life * 3.14159) * uPower * .9);
      }`,
      uniforms,
    ),
  );
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const position = new Vector3();
  const scale = new Vector3();
  return {
    group,
    duration: 7,
    stillAge: 3.6,
    update(age, power, out) {
      const beat = 0.98;
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      let ring = 0;
      spirits.forEach(({ spirit, body, arm, offset }, i) => {
        const appear = overshoot((age - 0.15 - i * 0.18) / 0.45) * power * (age > 0.15 + i * 0.18 ? 1 : 0);
        const t = (((age - offset * beat) % beat) + beat) % beat;
        const swing = t < 0.42 ? ramp(t, 0.1, 0.42) ** 3 : 1 - ramp(t, 0.46, 0.9);
        const hop = t > 0.55 ? Math.sin(((t - 0.55) / 0.43) * Math.PI) * 0.28 : 0;
        spirit.scale.setScalar(Math.max(0.001, appear));
        spirit.position.y = DAIS_TOP + hop + (1 - Math.min(1, appear)) * 1.4;
        arm.rotation.x = -0.55 + swing * 1.95;
        body.scale.y = 1 - swing * 0.1;
        ring = Math.max(ring, t > 0.42 ? Math.exp(-(t - 0.42) * 11) : 0);
      });
      uniforms.uStrike!.value = ring;
      const built = age < 1 ? 0 : ((age - 1) * 11) % (total + 26);
      for (let i = 0; i < total; i++) {
        const x = i % grid;
        const z = Math.floor(i / grid) % grid;
        const y = Math.floor(i / (grid * grid));
        const arrive = Math.min(1, Math.max(0, built - i));
        position.set((x - (grid - 1) / 2) * 0.46, y * 0.46 + 0.22 + (1 - arrive) * 2.2, (z - (grid - 1) / 2) * 0.46);
        scale.setScalar(arrive * power);
        matrix.compose(position, quaternion, scale);
        blocks.setMatrixAt(i, matrix);
      }
      blocks.instanceMatrix.needsUpdate = true;
      out.lightPos.set(FOCUS.x + 0.6, 3.2, FOCUS.z + 1.6);
      out.lightColor.set("#ff9a3c");
      out.lightPower = 6 + ring * 7;
      out.mood.set("#8a4a2a");
      out.shake = ring * 0.03;
      out.cast = 1 - ramp(age, 0.9, 1.5);
      out.flash = 0.2 * Math.exp(-age * 8);
    },
  };
}

export function createDeafeningBlast(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 } };
  const cycle = 3.9;
  const windUp = 0.62;
  const colors = ["vec3(.62, .34, 1.9)", "vec3(.03, .95, 1.3)", "vec3(1.9, .70, .06)"];
  colors.forEach((color, i) => {
    const wave = new Mesh(
      new PlaneGeometry(1, 1, 72, 8),
      createMaterial(shared, {
        blend: "add",
        uniforms: { ...uniforms, uOrder: { value: i } },
        vertex: `
          uniform float uAge;
          uniform float uOrder;
          varying vec2 vUv;
          varying float vLife;
          void main() {
            vUv = uv;
            float t = mod(uAge, ${cycle.toFixed(2)}) - ${windUp.toFixed(2)} - uOrder * .17;
            vLife = t;
            float reach = 1. + max(t, 0.) * 13.5;
            float a = (uv.x - .5) * 2.35;
            float height = (1.5 + reach * .24) * (1. - pow(abs(uv.x - .5) * 2., 2.) * .55);
            float curl = uv.y * uv.y;
            vec3 p = vec3(sin(a) * (reach - curl * 1.1), .35 + uv.y * height, 1.6 - cos(a) * (reach - curl * 1.1));
            p.xz += normalize(p.xz - vec2(0., 2.) + .001) * sin(uv.x * 40. + uTime * 22.) * .09;
            gl_Position = t < 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
          }
        `,
        fragment: `
          uniform float uPower;
          uniform float uOrder;
          varying vec2 vUv;
          varying float vLife;
          void main() {
            float n = noise2(vec2(vUv.x * 34., vUv.y * 5. - uTime * 6.)) * .6 + noise2(vec2(vUv.x * 80., vUv.y * 11. - uTime * 9.)) * .4;
            float crest = smoothstep(.72, .95, vUv.y + n * .16);
            float body = smoothstep(.42, .75, n) * (1. - vUv.y * .55);
            float sides = smoothstep(0., .12, vUv.x) * smoothstep(1., .88, vUv.x);
            float fade = exp(-max(vLife, 0.) * 1.15) * step(0., vLife);
            float ribs = step(.55, fract(vUv.y * 5. - vLife * 4.)) * .35;
            gl_FragColor = vec4(${color}, (crest * .7 + body * .10 + ribs * body * .4) * sides * fade * uPower);
          }
        `,
      }),
    );
    wave.frustumCulled = false;
    group.add(wave);
  });
  group.add(
    createParticles(
      shared,
      900,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = mod(uAge, ${cycle.toFixed(2)}) - ${windUp.toFixed(2)};
        float a = (s.x - .5) * 2.35;
        if (t < 0.) {
          float life = fract(s.y + uAge * 1.6);
          float angle = s.x * 6.283 + life * 3.;
          p = vec3(cos(angle) * mix(3., .3, life), 1.4 + (s.z - .5) * 2.4 * (1. - life), 1. + sin(angle) * mix(3., .3, life));
          size = .05;
          color = vec4(s.w < .34 ? vec3(1., .7, 2.3) : s.w < .67 ? vec3(.2, 1.3, 1.7) : vec3(2.2, 1., .2), life * uPower);
          return;
        }
        float life = t / (.8 + s.w * 1.7);
        if (life > 1.) { color = vec4(0.); return; }
        float reach = 1. + t * (6. + s.z * 9.);
        p = vec3(sin(a) * reach, .5 + s.y * 2.6 + sin(t * 5. + s.x * 30.) * .3 - life * s.y * 1.2, 1.6 - cos(a) * reach);
        size = .035 + s.w * .045;
        float pick = fract(s.w * 7.3);
        color = vec4(pick < .34 ? vec3(1., .7, 2.3) : pick < .67 ? vec3(.2, 1.3, 1.7) : vec3(2.2, 1., .2), (1. - life) * uPower);
      }`,
      uniforms,
    ),
  );
  return {
    group,
    duration: cycle + 0.6,
    stillAge: windUp + 0.62,
    update(age, power, out) {
      const t = (age % cycle) - windUp;
      uniforms.uAge!.value = age;
      uniforms.uPower!.value = power;
      const after = Math.max(0, t);
      const hit = t > 0 ? Math.exp(-after * 2.2) : 0;
      out.lightPos.set(0, 2.2, 0.4 - after * 12);
      out.lightColor.setHSL((0.72 + age * 0.35) % 1, 0.85, 0.68);
      out.lightPower = 3 + hit * 15;
      out.mood.set("#5b4bb8");
      out.shake = t > 0 ? 0.6 * Math.exp(-after * 3.2) : 0.04;
      out.flash = t > 0 ? 0.3 * Math.exp(-after * 7) : 0;
      out.cast = t < 0 ? ramp(t, -windUp, -0.15) : 1 - ramp(after, 0.6, 1.3);
      out.wind = t < 0 ? -0.5 : 0.8 * hit;
      out.blast = t > 0 && t < 1.6 ? 14 - after * 13.5 : -100;
      if (t > 0) {
        out.shockPos.set(0, 1.4, 1.6);
        out.shockRadius = after * 1.05;
        out.shockPower = Math.exp(-after * 2);
      }
    },
  };
}
