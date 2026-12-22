import { BackSide, BoxGeometry, Color, CylinderGeometry, Group, IcosahedronGeometry, Mesh, PlaneGeometry, Quaternion, Vector3 } from "three";

import { METEOR } from "../beats";
import {
  clamp01,
  createDebris,
  createGroundDecal,
  createMaterial,
  createParticles,
  DAIS_TOP,
  glslVector,
  overshoot,
  ramp,
  type SharedUniforms,
  type Spell,
  type Uniforms,
} from "./shared";
import { FIRE } from "./spells-fire";
import { FACE_NORMAL } from "./world";

const RADIUS = 1.62;
const SKY_START = new Vector3(17, 27, -40);
const HIT_POINT = new Vector3(3.6, DAIS_TOP + RADIUS, -15.5);
const ROLL_END = new Vector3(-2.2, DAIS_TOP + RADIUS, -5.7);
const ROLL_SECONDS = METEOR.burst - METEOR.impact - METEOR.freeze;
const WAY = ROLL_END.clone().sub(HIT_POINT).setY(0);
const LENGTH = WAY.length();
WAY.normalize();
const ACROSS = new Vector3(WAY.z, 0, -WAY.x);
const TABLET_FACING = -0.38;
const POP_SECONDS = 0.09;

const rolled = (clock: number) => 1 - (1 - clamp01((clock - METEOR.impact) / ROLL_SECONDS)) ** 1.35;

const CHECKS = METEOR.checks.map((at, i) => {
  const time = at - METEOR.freeze;
  const side = i % 2 ? -1 : 1;
  const place = HIT_POINT.clone()
    .lerp(ROLL_END, rolled(time))
    .addScaledVector(ACROSS, side * 2.75)
    .setY(DAIS_TOP);
  return { time, side, place };
});

const PATH = `
vec3 meteorAt(float t) {
  float fall = clamp(t / ${METEOR.impact.toFixed(2)}, 0., 1.);
  float roll = clamp((t - ${METEOR.impact.toFixed(2)}) / ${ROLL_SECONDS.toFixed(3)}, 0., 1.);
  return t < ${METEOR.impact.toFixed(2)}
    ? mix(${glslVector(SKY_START)}, ${glslVector(HIT_POINT)}, fall * fall)
    : mix(${glslVector(HIT_POINT)}, ${glslVector(ROLL_END)}, 1. - pow(1. - roll, 1.35));
}
`;

const pick = (values: readonly string[]) => values.reduceRight((rest, value, i) => (rest ? `(i < ${i}.5 ? ${value} : ${rest})` : value), "");

const TABLETS = `
vec3 tabletAt(float i) { return ${pick(CHECKS.map(({ place }) => glslVector(place)))}; }
float checkedAt(float i) { return ${pick(CHECKS.map(({ time }) => time.toFixed(3)))}; }
`;

function meteorAt(clock: number, target: Vector3) {
  if (clock < METEOR.impact) return target.lerpVectors(SKY_START, HIT_POINT, (clock / METEOR.impact) ** 2);
  target.lerpVectors(HIT_POINT, ROLL_END, rolled(clock));
  const roll = clamp01((clock - METEOR.impact) / ROLL_SECONDS);
  target.y += Math.abs(Math.sin(roll * 9)) * 0.35 * (1 - roll);
  for (const { time, side } of CHECKS) target.addScaledVector(ACROSS, side * 0.55 * Math.exp(-(((clock - time) / 0.17) ** 2)));
  return target;
}

function createRock(shared: SharedUniforms, uniforms: Uniforms) {
  return new Mesh(
    new IcosahedronGeometry(RADIUS, 4),
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vL;
        void main() {
          vec3 dir = normalize(position);
          float bump = fbm3(dir * 2.1) - .5;
          vL = dir;
          vec4 world = modelMatrix * vec4(dir * (${RADIUS.toFixed(2)} + bump * 1.2), 1.);
          vP = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        uniform float uHeat;
        varying vec3 vP;
        varying vec3 vL;
        ${FACE_NORMAL}
        ${FIRE}
        void main() {
          float n = fbm3(vL * 3.4 + 2.);
          float wide = mix(.026, .09, uHeat);
          float cracks = smoothstep(wide, .0, abs(n - .5));
          float cells = smoothstep(wide * .75, .0, abs(fbm3(vL * 5. + 9.) - .52)) * .7;
          vec3 color = shade(vec3(.11, .06, .075), faceNormal(vP), vP) * .4 + vec3(.022, .006, .008);
          float seams = max(cracks, cells * smoothstep(.42, .6, fbm3(vL * 1.7)));
          color += fire(seams * (.82 + .2 * sin(uTime * 7. + n * 30.))) * seams;
          color += fire(.55 + n * .5) * uHeat * uHeat;
          gl_FragColor = vec4(color, 1.);
        }
      `,
    }),
  );
}

function createFlames(shared: SharedUniforms, uniforms: Uniforms) {
  const flames = new Mesh(
    new CylinderGeometry(0.15, 1.95, 7, 26, 16, true).translate(0, 2.9, 0),
    createMaterial(shared, {
      blend: "add",
      side: BackSide,
      uniforms,
      fragment: `
        uniform float uPower;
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
  return flames;
}

function createTrail(shared: SharedUniforms, uniforms: Uniforms) {
  const trail = new Mesh(
    new PlaneGeometry(LENGTH, 3.2).rotateX(-Math.PI / 2),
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
          float roll = clamp((uAge - ${METEOR.impact.toFixed(2)}) / ${ROLL_SECONDS.toFixed(3)}, 0., 1.);
          float behind = 1. - pow(1. - roll, 1.35) - vUv.x + .06;
          float n = fbm(vP.xz * 1.5 + vec2(uTime * .3, -uTime * .6));
          float width = smoothstep(.5, .12, abs(vUv.y - .5) + (n - .5) * .5);
          float cooling = mix(smoothstep(1.4, 0., behind), 1., .25) * mix(1., .4, smoothstep(${METEOR.burst.toFixed(2)}, ${(METEOR.burst + 1.6).toFixed(2)}, uAge));
          float heat = width * (.45 + n * .95) * cooling * step(0., behind) * step(${METEOR.impact.toFixed(2)}, uAge);
          gl_FragColor = vec4(fire(heat) * 1.6, smoothstep(.12, .4, heat) * uPower * smoothstep(0., .05, vUv.x));
        }
      `,
    }),
  );
  trail.position.lerpVectors(HIT_POINT, ROLL_END, 0.5).setY(DAIS_TOP + 0.07);
  trail.rotation.y = Math.atan2(-WAY.z, WAY.x);
  return trail;
}

function createCrater(shared: SharedUniforms, uniforms: Uniforms) {
  const crater = createGroundDecal(
    shared,
    26,
    `uniform float uAge;
     uniform float uPower;
     varying vec2 vUv;
     ${FIRE}
     void main() {
       vec2 q = (vUv - .5) * 26.;
       float r = length(q);
       float after = uAge - ${METEOR.impact.toFixed(2)};
       float struck = step(0., after);
       float wave = smoothstep(1.7, 0., abs(r - max(after, 0.) * 17.)) * struck * exp(-after * 3.4);
       float warn = (1. - struck) * smoothstep(.16, .05, abs(r - 2.2 - 2.6 * smoothstep(0., -1., after))) * smoothstep(-1., -.6, after);
       float turn = atan(q.y, q.x) / 6.28318 + .5 + (noise2(q * .9) - .5) * .07;
       float spoke = turn * 11.;
       float split = smoothstep(.09 / max(r * .35, .4), 0., abs(fract(spoke) - .5)) * step(r, 2.6 + 3.2 * hash11(floor(mod(spoke, 11.)) + 2.)) * step(r, after * 40.);
       float ember = split * struck * (.62 + .5 * exp(-after * 1.2)) * (.8 + .3 * noise2(q * 3. + uTime));
       float glow = max(max(wave * .95, warn * .7), ember);
       gl_FragColor = vec4(fire(glow), smoothstep(.1, .4, glow) * uPower);
     }`,
    uniforms,
  );
  crater.position.set(HIT_POINT.x, DAIS_TOP + 0.06, HIT_POINT.z);
  return crater;
}

function createTablets(shared: SharedUniforms) {
  const geometry = new BoxGeometry(1.7, 2.3, 0.34).translate(0, 1.15, 0);
  return CHECKS.map((check) => {
    const uniforms: Uniforms = { uGlow: { value: 0 } };
    const mesh = new Mesh(
      geometry,
      createMaterial(shared, {
        uniforms,
        vertex: `
          varying vec3 vP;
          varying vec3 vN;
          varying vec2 vUv;
          varying float vFace;
          void main() {
            vUv = uv;
            vFace = normal.z;
            vec4 world = modelMatrix * vec4(position, 1.);
            vP = world.xyz;
            vN = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragment: `
          uniform float uGlow;
          varying vec3 vP;
          varying vec3 vN;
          varying vec2 vUv;
          varying float vFace;
          void main() {
            vec3 albedo = mix(vec3(.20, .16, .24), vec3(.42, .37, .46), uDay) * (.75 + .5 * noise2(vUv * vec2(5., 7.) + vP.x));
            vec3 color = shade(albedo, normalize(vN), vP);
            if (abs(vFace) > .5) {
              vec2 q = (vUv - vec2(.5, .54)) * vec2(1.7, 2.3) / .145;
              vec2 cell = floor(q + .5);
              float cross = step(abs(abs(cell.x) - abs(cell.y)), .5) * step(abs(cell.x), 3.5);
              float tick = max(step(abs(cell.y - abs(cell.x + 1.) + 2.), .5), step(abs(cell.y - abs(cell.x + 1.) + 1.), .5)) * step(abs(cell.x), 3.5);
              vec2 e = min(vUv, 1. - vUv) * vec2(1.7, 2.3);
              float rim = step(min(e.x, e.y), .09);
              if (vFace > 0.) color = mix(color, vec3(1.25, .20, .05) * (.8 + .25 * sin(uTime * 5.)), cross) + rim * vec3(.20, .03, .01);
              else color = mix(color, vec3(1.25, 1.2, 1.35) * (.85 + uGlow * 2.2), tick) + rim * vec3(.42, .40, .52) * (.6 + uGlow);
            }
            gl_FragColor = vec4(fogged(color, vP), 1.);
          }
        `,
      }),
    );
    mesh.position.copy(check.place);
    return { ...check, mesh, uniforms };
  });
}

const EMBER = new Color("#ff7a24");
const WHITE_HOT = new Color("#ffe2b8");
const CALM = new Color("#b9a4ff");

export function createMeteor(shared: SharedUniforms): Spell {
  const group = new Group();
  const uniforms: Uniforms = { uAge: { value: 0 }, uPower: { value: 0 }, uHeat: { value: 0 } };
  const rock = createRock(shared, uniforms);
  const flames = createFlames(shared, uniforms);
  const tablets = createTablets(shared);
  const debris = createDebris(
    shared,
    130,
    `uniform float uAge;
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float last = step(.6, fract(s.w * 13.7));
      float t = uAge - mix(${METEOR.impact.toFixed(2)}, ${METEOR.burst.toFixed(2)}, last);
      float gone = step(0., t);
      t = max(t, 0.);
      float a = s.x * 6.28318;
      float speed = mix(3. + s.z * 8., 4. + s.z * 11., last);
      p = mix(${glslVector(HIT_POINT)} - vec3(0., 1.2, 0.), ${glslVector(ROLL_END)}, last) + vec3(sin(a), 0., cos(a)) * (1. + speed * (1. - exp(-t * 1.3)) / 1.3);
      p.y = max(p.y + t * (4.5 + s.y * 7.) - t * t * 7.5, ${(DAIS_TOP + 0.08).toFixed(2)});
      size = vec3(.12 + s.y * .34, .12 + s.z * .24, .14 + s.w * .26) * gone * smoothstep(2. + s.y, 1.2 + s.y, t);
      spin = vec2(s.w * 9. + (s.y - .5) * 18. * (1. - exp(-t * 1.6)), a + s.z * 6. * (1. - exp(-t)));
    }`,
    `${FIRE}
    void main() {
      vec3 color = shade(mix(vec3(.16, .12, .20), vec3(.40, .34, .42), uDay), normalize(vN), vP);
      gl_FragColor = vec4(color + fire(.72) * step(.62, vPick) * .8, 1.);
    }`,
    uniforms,
  );
  group.add(
    rock,
    flames,
    debris,
    createTrail(shared, uniforms),
    createCrater(shared, uniforms),
    ...tablets.map(({ mesh }) => mesh),
    createParticles(
      shared,
      1300,
      `${PATH}
      ${FIRE}
      ${TABLETS}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float kind = fract(s.z * 17.3);
        float a = s.y * 6.283;
        vec3 dir = vec3(cos(a), .5 + s.w * 1.3, sin(a));
        if (kind < .46) {
          float birth = s.x * ${METEOR.burst.toFixed(2)};
          float span = .5 + s.w * 1.1;
          float t = uAge - birth;
          float life = t / span;
          if (life < 0. || life > 1.) { color = vec4(0.); return; }
          p = meteorAt(birth) + dir * (.9 + t * .9) + vec3(0., t * 1.4, 0.);
          size = mix(.17, .05, life) * (.6 + s.w * .7);
          color = vec4(fire(1. - life * .85), (1. - life * life) * uPower);
        } else {
          float spark = step(.80, kind);
          float i = floor(s.x * 4.);
          float last = step(.63, kind) * (1. - spark);
          float start = spark > .5 ? checkedAt(i) : mix(${METEOR.impact.toFixed(2)}, ${METEOR.burst.toFixed(2)}, last);
          float span = mix(.7 + s.w * 1.1, .35 + s.w * .5, spark) + last * s.w * 1.8;
          float t = uAge - start;
          float life = t / span;
          if (life < 0. || life > 1.) { color = vec4(0.); return; }
          vec3 origin = spark > .5 ? tabletAt(i) + vec3(0., 1.3, 0.) : last > .5 ? ${glslVector(ROLL_END)} : ${glslVector(HIT_POINT)};
          float speed = mix(5. + s.w * 6., 3. + s.w * 4., max(spark, last));
          p = origin + dir * speed * (1. - exp(-t * 1.8)) / 1.8;
          p.y -= t * t * mix(4.5, .3, last);
          size = mix(.17, .05, life) * (.6 + s.w * .7);
          color = vec4(mix(fire(1. - life * .85), vec3(1.7, 1.6, 1.9), spark * .7), (1. - life * life) * uPower);
        }
        p.y = max(p.y, .42);
        p.xz += (vec2(noise2(p.xz + uTime), noise2(p.zx + uTime)) - .5) * .7;
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      220,
      `${PATH}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float birth = s.x * ${(METEOR.burst + 0.2).toFixed(2)};
        float life = (uAge - birth) / (1.1 + s.w * 1.6);
        if (life < 0. || life > 1.) { color = vec4(0.); return; }
        p = meteorAt(birth) + vec3(s.y - .5, .6 + life * 3.2, s.z - .5) * vec3(1.8 + life * 2., 1., 1.8 + life * 2.);
        size = .22 + life * .5;
        color = vec4(vec3(.10, .075, .12) + uLightColor * .012, (1. - life) * .5 * uPower);
      }`,
      uniforms,
      "alpha",
    ),
  );

  const back = new Vector3();
  const up = new Vector3(0, 1, 0);
  const axle = new Vector3().crossVectors(up, WAY).normalize();
  const spin = new Quaternion();
  return {
    group,
    duration: METEOR.duration,
    stillAge: METEOR.burst - 0.05,
    update(age, power, out) {
      const struck = age >= METEOR.impact;
      const clock = struck ? Math.max(METEOR.impact, age - METEOR.freeze) : age;
      const after = clock - METEOR.impact;
      const frozen = struck && after <= 0;
      const done = clock - METEOR.burst;
      const swelling = ramp(clock, METEOR.burst - 0.4, METEOR.burst);
      uniforms.uAge!.value = clock;
      uniforms.uPower!.value = power;
      uniforms.uHeat!.value = Math.max(swelling, struck ? 0.75 * Math.exp(-after * 3.2) : 0);

      meteorAt(clock, rock.position);
      rock.visible = done < POP_SECONDS;
      rock.scale.setScalar(Math.max(0.001, (1 + swelling * 0.16 + Math.max(0, done) * 5) * power));
      if (frozen) rock.scale.set(1.14 * power, 0.84 * power, 1.14 * power);
      rock.quaternion.setFromAxisAngle(axle, struck ? (rolled(clock) * LENGTH) / RADIUS : (clock - METEOR.impact) * 4);
      meteorAt(Math.max(0, clock - 0.05), back).sub(rock.position);
      if (struck) back.y = 0.14;
      if (back.lengthSq() > 1e-6) flames.quaternion.copy(spin.setFromUnitVectors(up, back.normalize()));
      flames.visible = done < 0;
      flames.position.copy(rock.position);
      flames.scale.set(1.05, struck ? 0.62 : 1.8, 1.05).multiplyScalar(Math.max(0.001, power));
      debris.visible = (after > 0 && after < 3) || (done > 0 && done < 3);

      let knock = 0;
      for (const [i, { time, side, mesh, uniforms: own }] of tablets.entries()) {
        const since = clock - time;
        const turn = 1 - (1 - clamp01(since / 0.6)) ** 3;
        const jolt = since > 0 ? Math.exp(-since * 4.5) : 0;
        const rise = overshoot((clock - 0.18 - i * 0.12) / 0.4) * power;
        knock = Math.max(knock, since > 0 ? Math.exp(-since * 7) : 0);
        mesh.visible = clock > 0.18 + i * 0.12;
        mesh.scale.set(1, Math.max(0.001, rise), 1);
        mesh.position.y = DAIS_TOP + jolt * 0.5 * Math.sin(Math.min(since * 7, Math.PI));
        mesh.rotation.set(0, TABLET_FACING + side * turn * Math.PI * 3, -side * jolt * 0.35);
        own.uGlow!.value = jolt;
      }

      const hit = after > 0 ? Math.exp(-after * 4.5) : 0;
      const burst = done > 0 ? Math.exp(-done * 4) : 0;
      out.mood.set("#a8431f").lerp(CALM, 0.35 * ramp(done, 0.2, 1.6));
      out.rift = 0.6 * (1 - ramp(clock, 0.7, 1.7));
      out.lightPos.copy(rock.position);
      out.lightPos.y += 1.4;
      out.shockPos.copy(HIT_POINT);

      if (!struck) {
        const near = (clock / METEOR.impact) ** 2;
        out.lightColor.copy(EMBER);
        out.lightPower = 2 + near * 7;
        out.dim = ramp(age, 0, 0.6) * 0.45 * (1 - near * 0.5);
        out.push = near * 0.9;
        out.zoom = near * 0.03;
        out.shake = near * near * 0.3;
        out.wind = 0.4 + near;
        return;
      }
      if (frozen) {
        out.lightColor.copy(WHITE_HOT);
        out.lightPower = 24;
        out.flash = 0.3;
        out.push = 0.9;
        out.zoom = 0.03;
        out.pace = 0;
        return;
      }

      const rolling = done < 0 ? 1 : 0;
      out.lightColor.copy(EMBER).lerp(WHITE_HOT, Math.max(hit, burst) * 0.7);
      out.lightPower = rolling ? 4.8 + hit * 22 + swelling * 5 + Math.sin(age * 31) * 0.6 : 2.6 + burst * 20;
      out.shake = Math.max(hit * 1.05, rolling * (0.09 + knock * 0.34), burst * 0.7);
      out.flash = hit * 0.3 + burst * 0.22;
      out.push = -1.2 * Math.exp(-after * 2.6) + rolling * knock * 0.22 - burst * 0.6;
      out.zoom = -0.05 * Math.exp(-after * 3);
      out.roll = 0.04 * Math.exp(-after * 3.2) * Math.cos(after * 15);
      out.wind = 0.4 + 1.6 * Math.exp(-after * 1.8);
      out.blast = after < 1.6 ? after * 17 : -100;
      if (done > 0) out.shockPos.copy(ROLL_END);
      const ring = done > 0 ? done : after;
      const strength = done > 0 ? 0.6 : 1;
      out.shockRadius = ring;
      out.shockPower = strength * Math.exp(-ring * 3);
      out.quakeRadius = 28 * (1 - Math.exp(-ring * 1.7));
      out.quakePower = 1.4 * strength * Math.exp(-ring * 1.5);
      out.pace = 0.4 + 0.6 * ramp(after, 0.15, 0.7);
    },
  };
}
