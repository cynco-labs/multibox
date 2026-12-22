import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from "three";

import {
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

export const FIRE = `
vec3 fire(float heat) {
  vec3 color = mix(vec3(.22, .012, .012), vec3(1.35, .15, .015), smoothstep(.15, .5, heat));
  color = mix(color, vec3(2.5, .68, .06), smoothstep(.45, .75, heat));
  return mix(color, vec3(3.1, 1.75, .62), smoothstep(.78, 1., heat));
}
`;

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
