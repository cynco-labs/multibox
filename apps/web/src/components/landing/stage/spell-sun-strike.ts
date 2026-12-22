import {
  BackSide,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  FrontSide,
  Group,
  IcosahedronGeometry,
  type Material,
  Mesh,
  PlaneGeometry,
  Vector2,
  Vector3,
} from "three";

import { SUN } from "../beats";
import {
  CASTER,
  createDebris,
  createGroundDecal,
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
import { FIRE } from "./spells-fire";
import { FACE_NORMAL } from "./world";

const LAIR = new Vector3(-3.4, 0, -30);
const FACING = 0.3;
const UP = new Vector3(0, 1, 0);
const LEGS = [
  { hip: 0.62, foot: [2.5, 2.7] },
  { hip: 0.24, foot: [3.5, 1.05] },
  { hip: -0.16, foot: [3.5, -1.15] },
  { hip: -0.55, foot: [2.7, -3.1] },
] as const;
const EYES = [
  [0.17, 0.12, 0.44, 0.17],
  [0.4, 0.17, 0.3, 0.11],
  [0.13, 0.36, 0.34, 0.09],
  [0.33, 0.37, 0.2, 0.07],
] as const;

const TIMES = `
const float LOCK = ${SUN.lock.toFixed(2)};
const float IMPACT = ${SUN.impact.toFixed(2)};
const float FADE = ${SUN.fade.toFixed(2)};
`;

const EYE_PLACE = `
float narrowView() { return step(projectionMatrix[1][1] / projectionMatrix[0][0], .8); }
vec3 eyeAt(vec2 q) {
  vec2 reach = vec2(${FOCUS.x.toFixed(1)}, ${FOCUS.z.toFixed(1)}) - cameraPosition.xz;
  float rise = mix(.36, .245, smoothstep(10., 21., length(reach))) - narrowView() * .085;
  vec3 ahead = normalize(vec3(reach.x, 0., reach.y));
  vec3 toward = ahead * cos(rise) + vec3(0., sin(rise), 0.);
  vec3 side = normalize(cross(ahead, vec3(0., 1., 0.)));
  return cameraPosition + toward * 70. + (side * q.x + cross(side, toward) * q.y) * mix(8., 5., narrowView());
}
`;

function scuttled(clock: number) {
  return 0.5 * ramp(clock, 0, 0.62) + 0.34 * ramp(clock, 0.82, 1.2) + 0.16 * ramp(clock, 1.36, 1.62);
}

function createMonster(shared: SharedUniforms, uniforms: Uniforms) {
  const root = new Group();
  const trunk = new Group();
  const skin = (lumps: string, veins: string) =>
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vL;
        void main() {
          vL = normalize(position);
          vec4 world = modelMatrix * vec4(position * (${lumps}), 1.);
          vP = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        uniform float uBurn;
        uniform float uBeam;
        varying vec3 vP;
        varying vec3 vL;
        ${FACE_NORMAL}
        ${FIRE}
        void main() {
          float grain = noise3(vP * 3.4) * .7 + noise3(vP * 9.) * .3;
          float left = grain - uBurn * 1.15 + .12;
          if (uBurn > 0. && left < .0) discard;
          vec3 n = faceNormal(vP);
          vec3 eye = normalize(cameraPosition - vP);
          vec3 color = shade(mix(vec3(.10, .075, .13), vec3(.17, .13, .20), uDay), n, vP);
          float rim = pow(1. - max(dot(n, eye), 0.), 2.5);
          color += rim * (uLightColor * .10 + vec3(.05, .03, .09));
          color += pow(max(dot(reflect(-uKeyDir, n), eye), 0.), 14.) * vec3(.5, .45, .7);
          ${veins}
          color *= 1. - uBeam * .94;
          color += fire(.40 + .45 * smoothstep(.10, .0, left)) * smoothstep(.12, .0, left) * step(.001, uBurn);
          gl_FragColor = vec4(fogged(color, vP), 1.);
        }
      `,
    });
  const shell = skin("1.", "");
  const belly = skin(
    "1. + .10 * sin(vL.z * 11.) + (noise3(vL * 4.) - .5) * .22",
    "color += fire(.34 + .26 * sin(uTime * 5.) * sin(uTime * 1.7)) * smoothstep(.055, .0, abs(noise3(vL * 3.6 + 2.) - .5)) * .9;",
  );
  const glare = createMaterial(shared, {
    uniforms,
    fragment: `
      uniform float uBurn;
      varying vec2 vUv;
      void main() {
        if (uBurn > .2) discard;
        gl_FragColor = vec4(mix(vec3(4.2, .20, .05), vec3(5., 2.2, .9), step(max(abs(vUv.x - .5), abs(vUv.y - .5)), .2)), 1.);
      }
    `,
  });

  const add = (parent: Group, geometry: BoxGeometry | ConeGeometry | IcosahedronGeometry, material: Material, place: readonly [number, number, number], scale: readonly [number, number, number]) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...place);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  };
  const lump = new IcosahedronGeometry(1, 2);
  add(trunk, new IcosahedronGeometry(1, 3), belly, [0, 0.55, -1.75], [1.3, 1.15, 1.6]);
  add(trunk, lump, shell, [0, 0, 0], [0.8, 0.55, 0.95]);
  const head = new Group();
  head.position.set(0, 0, 0.98);
  add(head, lump, shell, [0, 0.05, 0], [0.58, 0.46, 0.5]);
  const jaws = [-1, 1].map((side) => {
    const jaw = new Group();
    jaw.position.set(side * 0.24, -0.16, 0.36);
    add(jaw, new ConeGeometry(0.17, 0.95, 5).rotateX(Math.PI).translate(0, -0.42, 0), shell, [0, 0, 0], [1, 1, 1]);
    head.add(jaw);
    return { jaw, side };
  });
  const lens = new BoxGeometry(1, 1, 1);
  for (const [x, y, z, size] of EYES) {
    for (const side of [-1, 1]) add(head, lens, glare, [side * x, y, z], [size, size, size]);
  }
  trunk.add(head);
  root.add(trunk);

  const thigh = new CylinderGeometry(0.13, 0.2, 1, 5).translate(0, 0.5, 0);
  const shin = new CylinderGeometry(0.025, 0.14, 1, 5).translate(0, 0.5, 0);
  const legs = LEGS.flatMap(({ hip, foot }, pair) =>
    [-1, 1].map((side) => {
      const upper = new Mesh(thigh, shell);
      const lower = new Mesh(shin, shell);
      root.add(upper, lower);
      return { hip: new Vector3(side * 0.6, 0.05, hip), foot: new Vector3(side * foot[0], 0, foot[1]), side, pair, upper, lower };
    }),
  );

  const hip = new Vector3();
  const foot = new Vector3();
  const knee = new Vector3();
  const way = new Vector3();
  const curled = new Vector3();
  const stretch = (bone: Mesh, from: Vector3, to: Vector3) => {
    way.subVectors(to, from);
    const length = way.length();
    bone.position.copy(from);
    bone.scale.set(1, length, 1);
    bone.quaternion.setFromUnitVectors(UP, way.divideScalar(length));
  };

  const pose = (clock: number, struck: number) => {
    const walked = scuttled(clock);
    const pace = Math.min(1, Math.abs(scuttled(clock + 0.02) - walked) * 60);
    const fear = overshoot((clock - SUN.lock) / 0.2) * (clock > SUN.lock ? 1 : 0);
    const crushed = ramp(struck, 0, 0.16);
    const dead = ramp(struck, 0.35, 0.75);
    const twitch = Math.exp(-(((clock - SUN.buzz - 1.1) / 0.05) ** 2)) + 0.7 * Math.exp(-(((clock - SUN.buzz - 1.32) / 0.04) ** 2));
    const shiver = Math.sin(clock * 71) * 0.035 * fear;
    root.position.lerpVectors(LAIR, FOCUS, walked);
    root.position.y = DAIS_TOP * ramp(walked, 0.55, 0.7);
    root.rotation.y = FACING * walked + Math.sin(walked * 11) * 0.12 * pace;
    trunk.position.set(shiver, 1.35 + Math.sin(walked * 90) * 0.1 * pace + fear * 0.55 - crushed * 1.25 + dead * 0.1, -fear * 0.25);
    trunk.rotation.set((-fear * 0.42 + crushed * 0.3) * (1 - dead), 0, shiver * (1 - dead) + dead * Math.PI);
    head.rotation.x = -fear * 0.25 + Math.sin(clock * 3.1) * 0.06;
    for (const { jaw, side } of jaws) jaw.rotation.z = side * (0.12 + fear * 0.55 + Math.abs(Math.sin(clock * 9)) * 0.14);
    trunk.updateMatrix();
    for (const leg of legs) {
      const step = walked * 58 + (leg.pair + (leg.side > 0 ? 1 : 0)) * Math.PI;
      foot.copy(leg.foot);
      foot.z += Math.cos(step) * 0.75 * pace;
      foot.y += Math.max(0, Math.sin(step)) * 0.7 * pace;
      const reared = leg.pair === 0 ? fear * (1 - crushed) : 0;
      foot.y += reared * (3.9 + Math.sin(clock * 23 + leg.side) * 0.16);
      foot.x += leg.side * (reared * 0.3 + crushed * 0.5);
      foot.z += reared * 0.5;
      hip.copy(leg.hip);
      hip.x *= 1 - 2 * dead;
      hip.applyMatrix4(trunk.matrix);
      knee.lerpVectors(hip, foot, 0.42);
      knee.x += leg.side * (0.35 + reared * 0.9);
      knee.y += 1.75 * (1 - crushed * 0.75) - reared * 1.5;
      if (dead > 0) {
        const jerk = leg.pair === 1 && leg.side > 0 ? twitch : 0;
        curled.set(leg.side * (1.35 + leg.pair * 0.08 + jerk * 0.5), 1.75 + (leg.pair % 2) * 0.25 + jerk * 0.35, leg.hip.z * 1.9);
        knee.lerp(curled, dead);
        curled.set(leg.side * (0.22 + jerk * 1.5), 1.5 + leg.pair * 0.13 + jerk * 1.2, leg.hip.z * 1.2);
        foot.lerp(curled, dead);
      }
      stretch(leg.upper, hip, knee);
      stretch(leg.lower, knee, foot);
    }
  };
  return { root, pose };
}

function createEye(shared: SharedUniforms, uniforms: Uniforms) {
  const eye = new Mesh(
    new PlaneGeometry(1, 1),
    createMaterial(shared, {
      blend: "alpha",
      uniforms,
      vertex: `
        varying vec2 vQ;
        varying float vNarrow;
        ${EYE_PLACE}
        void main() {
          vNarrow = narrowView();
          vQ = position.xy * 22.;
          vec3 p = eyeAt(vQ);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }
      `,
      fragment: `
        uniform float uDread;
        uniform float uOpen;
        uniform float uRage;
        uniform vec2 uGaze;
        varying vec2 vQ;
        varying float vNarrow;
        ${FIRE}
        void main() {
          float r = length(vQ);
          vec2 way = vQ / max(r, .001);
          float lick = noise3(vec3(way * 2.8, r * 1.5 - uTime * 1.5)) * .65 + noise3(vec3(way * 7., r * 3. - uTime * 2.6)) * .35;
          float spikes = pow(noise3(vec3(way * 5.5, uTime * .35)), 3.) * exp(-max(r - 1., 0.) * mix(1.1, .55, uRage));
          float corona = smoothstep(.30, .95, lick * 1.15 + .42 - max(r - 1., 0.) * mix(1.5, .9, uRage)) * step(.97, r);
          float heat = max(corona * .95, spikes * 1.7 * step(.97, r));
          heat = max(heat, smoothstep(.07, .0, abs(r - 1.)) * .9);

          float ragged = (noise2(vec2(vQ.x * 9., uTime * 1.4)) - .5) * .07 * uOpen;
          float lid = uOpen * .60 * (1. - vQ.x * vQ.x / .74) + ragged;
          float gap = lid - abs(vQ.y);
          float inside = step(0., gap) * step(.02, uOpen);
          vec2 g = vQ - uGaze;
          float rr = length(g);
          vec2 spoke = g / max(rr, .001);
          float fibre = noise3(vec3(spoke * 7., rr * 4. - uTime * .9)) * .6 + noise3(vec3(spoke * 17., rr * 2.)) * .4;
          float iris = smoothstep(.52, .47, rr);
          float slit = step(abs(g.x) / mix(.085, .22, uRage) + pow(abs(g.y) / .44, 2.), 1.);
          vec3 ball = vec3(.05, .004, .006) + fire(.30) * smoothstep(.07, .0, abs(noise2(vQ * 8.) - .5)) * .8;
          ball = mix(ball, fire(.46 + fibre * .55 - rr * .25 + uRage * .3) * 1.15, iris);
          ball *= mix(1., .25, smoothstep(.40, .52, rr) * iris);
          ball = mix(ball, vec3(.004, 0., .004), slit);
          ball += fire(.95) * smoothstep(.05, .0, abs(gap)) * .7;

          vec3 color = fire(heat) * smoothstep(.12, .4, heat) * (.55 + uRage * .5) * mix(.62, 1., uDay);
          color = mix(color, ball * (.62 + uRage * .7) * mix(.80, 1., uDay), inside);
          float night = mix(.80, .985, uDay) * smoothstep(9.5, 2.6, r + noise2(vQ * .7 + uTime * .1) * 1.6) * mix(1., mix(1., .45, uDay), vNarrow);
          float cover = max(max(step(r, 1.), smoothstep(.12, .4, heat)), night);
          color = mix(vec3(.018, .006, .014), color, max(step(r, 1.), smoothstep(.12, .4, heat)));
          gl_FragColor = vec4(color, cover * uDread);
        }
      `,
    }),
  );
  eye.frustumCulled = false;
  eye.renderOrder = -1;
  return eye;
}

function createBeam(shared: SharedUniforms, uniforms: Uniforms) {
  const layer = (radius: number, side: typeof BackSide | typeof FrontSide, paint: string) => {
    const mesh = new Mesh(
      new CylinderGeometry(radius, radius, 60, 40, 1, true).translate(0, 30, 0),
      createMaterial(shared, {
        blend: "add",
        side,
        uniforms,
        fragment: `
          uniform float uBeam;
          varying vec3 vP;
          varying vec3 vN;
          varying vec2 vUv;
          void main() {
            float facing = abs(dot(normalize(vec3(vN.x, 0., vN.z)), normalize(vec3(cameraPosition.x - vP.x, 0., cameraPosition.z - vP.z))));
            float a = vUv.x * 6.28318;
            float streak = noise3(vec3(cos(a) * 5., sin(a) * 5., vP.y * .16 + uTime * 11.)) * .6 + noise3(vec3(cos(a) * 14., sin(a) * 14., vP.y * .4 + uTime * 19.)) * .4;
            float rings = smoothstep(.80, .95, fract(vP.y * .16 + uTime * 3.4));
            ${paint}
            gl_FragColor.rgb *= mix(.52, 1., uDay);
          }
        `,
      }),
    );
    mesh.position.set(FOCUS.x, DAIS_TOP, FOCUS.z);
    mesh.frustumCulled = false;
    return mesh;
  };
  return [
    layer(3.5, BackSide, "gl_FragColor = vec4(mix(vec3(2.0, .52, .04), vec3(3., 1.5, .4), streak), smoothstep(.0, .7, facing) * (.12 + streak * .42 + rings * .22) * uBeam);"),
    layer(2.4, BackSide, "gl_FragColor = vec4(vec3(1.9, 1.35, .62), smoothstep(.0, .5, facing) * (.62 + streak * .5) * uBeam);"),
    layer(3.7, FrontSide, "gl_FragColor = vec4(vec3(2.4, .85, .12), smoothstep(.55, .85, streak + rings * .12) * pow(1. - facing, .6) * .5 * uBeam);"),
  ];
}

function createLaser(shared: SharedUniforms, uniforms: Uniforms) {
  const laser = new Mesh(
    new CylinderGeometry(0.045, 0.045, 60, 6, 1, true).translate(0, 30, 0),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uAim;
        varying vec3 vP;
        void main() { gl_FragColor = vec4(vec3(4., .35, .08), uAim * (.7 + .3 * step(.5, fract(uTime * 17.))) * step(1. - uAim, vP.y / 60. + .02)); }
      `,
    }),
  );
  laser.position.set(FOCUS.x, DAIS_TOP + 1.7, FOCUS.z);
  laser.frustumCulled = false;
  return laser;
}

function createFireWall(shared: SharedUniforms, uniforms: Uniforms) {
  const wall = new Mesh(
    new CylinderGeometry(1, 1, 1, 64, 1, true).translate(0, 0.5, 0),
    createMaterial(shared, {
      blend: "add",
      uniforms,
      fragment: `
        uniform float uWall;
        varying vec2 vUv;
        ${FIRE}
        void main() {
          float a = vUv.x * 6.28318;
          vec2 way = vec2(cos(a), sin(a));
          float n = noise3(vec3(way * 9., vUv.y * 2.4 - uTime * 7.)) * .6 + noise3(vec3(way * 24., vUv.y * 5. - uTime * 11.)) * .4;
          float heat = n * 1.35 - vUv.y * 1.05 + .30;
          gl_FragColor = vec4(fire(heat), smoothstep(.22, .5, heat) * uWall * mix(.5, 1., uDay));
        }
      `,
    }),
  );
  wall.position.set(FOCUS.x, DAIS_TOP - 0.1, FOCUS.z);
  wall.frustumCulled = false;
  return wall;
}

function createScorch(shared: SharedUniforms, uniforms: Uniforms) {
  return createGroundDecal(
    shared,
    34,
    `uniform float uAge;
    uniform float uPower;
    varying vec2 vUv;
    ${TIMES}
    ${FIRE}
    void main() {
      vec2 q = (vUv - .5) * 34.;
      q.y = -q.y;
      float r = length(q);
      float a = atan(q.y, q.x) / 6.28318 + .5;
      float after = uAge - IMPACT;
      float struck = step(0., after);
      after = max(after, 0.);

      float arm = smoothstep(LOCK - .15, IMPACT - .12, uAge);
      float seen = smoothstep(LOCK - .2, LOCK, uAge) * (1. - struck);
      float ring = smoothstep(.12, .04, abs(r - mix(9.5, 3.5, arm)));
      float inner = smoothstep(.09, .03, abs(r - 3.5)) * step(.12, fract(a * 8. - uTime * .3));
      float teeth = step(.5, fract(a * 36. + uTime * .25)) * step(3.6, r) * step(r, mix(9.2, 4.1, arm)) * .22;
      float mark = (ring + inner * arm + teeth) * seen;

      float turn = a + (noise2(q * .8) - .5) * .06;
      float spoke = turn * 17.;
      float split = smoothstep(.10 / max(r * .3, .4), 0., abs(fract(spoke) - .5)) * step(3.2, r) * step(r, 4.6 + 3.6 * hash11(floor(mod(spoke, 17.)) + 2.)) * step(r, after * 40.);
      float melt = smoothstep(4.6, 2.6, r + noise2(q * 1.6) * 1.5) * mix(.55, 1., exp(-after * .75)) * (.55 + .5 * noise2(q * 2.4 + uTime * .5)) * struck;
      float glow = max(split * struck * (.55 + .4 * exp(-after)), melt * step(.02, after));
      vec3 color = mark > .01 ? vec3(3.4, .30, .07) : fire(glow);
      gl_FragColor = vec4(color, max(min(mark, 1.), smoothstep(.12, .45, glow)) * uPower);
    }`,
    uniforms,
  );
}

const CALLED = new Color("#ff5a2c");
const WHITE_HOT = new Color("#fff0cf");
const EMBER = new Color("#ff9a3a");
const DREAD = new Color("#6d1a1c");
const BLAZE = new Color("#c8701c");
const CALM = new Color("#a26a3c");

export function createSunStrike(shared: SharedUniforms): Spell {
  const group = new Group();
  const gaze = new Vector2();
  const uniforms: Uniforms = {
    uAge: { value: 0 },
    uPower: { value: 0 },
    uBurn: { value: 0 },
    uDread: { value: 0 },
    uOpen: { value: 0 },
    uRage: { value: 0 },
    uGaze: { value: gaze },
    uBeam: { value: 0 },
    uAim: { value: 0 },
    uWall: { value: 0 },
  };
  const monster = createMonster(shared, uniforms);
  const eye = createEye(shared, uniforms);
  const beam = createBeam(shared, uniforms);
  const laser = createLaser(shared, uniforms);
  const wall = createFireWall(shared, uniforms);
  const brood = createDebris(
    shared,
    90,
    `uniform float uAge;
    ${TIMES}
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float lead = s.z * .5;
      float run = smoothstep(lead, lead + 1.15, uAge);
      float a = -1.57 + (s.x - .5) * 2.6 * mix(.55, 1.9, run);
      float r = mix(20. + s.y * 9., 3.4 + s.y * 4.6, run);
      float moving = run * (1. - run) * 4.;
      float t = max(uAge - IMPACT, 0.);
      a += sin(uAge * (9. + s.w * 8.) + s.x * 40.) * .05 * (moving + .15);
      r += t * (14. + s.w * 10.);
      p = vec3(cos(a) * r, .14 + ${DAIS_TOP.toFixed(2)} * smoothstep(8.4, 7.6, r) + abs(sin(uAge * 31. + s.w * 60.)) * .07 * moving, ${FOCUS.z.toFixed(1)} + sin(a) * r);
      p.y += t * (3. + s.y * 9.) - t * t * 7.;
      size = vec3(.26, .17, .40) * (.6 + s.w * .8) * step(.01, run) * smoothstep(.5 + s.y * .3, .1, t);
      spin = vec2(t * 14. * (s.y - .5), a - 1.57 + sin(uAge * 13. + s.y * 30.) * .35 * moving);
    }`,
    `uniform float uAge;
    ${TIMES}
    ${FIRE}
    void main() {
      vec3 color = shade(mix(vec3(.05, .035, .07), vec3(.10, .08, .13), uDay), normalize(vN), vP);
      color += vec3(2.6, .14, .04) * step(.55, vPick) * step(.8, vN.z) + fire(.8) * step(IMPACT + .01, uAge);
      gl_FragColor = vec4(fogged(color, vP), 1.);
    }`,
    uniforms,
  );
  const rubble = createDebris(
    shared,
    130,
    `uniform float uAge;
    ${TIMES}
    void debris(vec4 s, inout vec3 p, inout vec3 size, inout vec2 spin) {
      float lift = smoothstep(LOCK, IMPACT, uAge);
      float t = max(uAge - IMPACT, 0.);
      float a = s.x * 6.28318 + lift * .5;
      float r = 2.6 + s.y * 5.4 + (8. + s.z * 13.) * (1. - exp(-t * 1.5)) / 1.5;
      float h = lift * lift * (.4 + s.w * 3.4) * (1. - .85 * smoothstep(.2, .8, sin(a)));
      p = vec3(cos(a) * r, max(${(DAIS_TOP + 0.05).toFixed(2)}, .2 + h + t * (5. + s.w * 8.) - t * t * 8.5), ${FOCUS.z.toFixed(1)} + sin(a) * r);
      size = vec3(.10 + s.y * .30, .10 + s.z * .22, .12 + s.w * .24) * smoothstep(0., .25, lift) * smoothstep(2.4 + s.y, 1.5 + s.y, t);
      spin = vec2(lift * s.z * 3. + (s.y - .5) * 20. * (1. - exp(-t * 1.6)), a + lift * s.w * 4.);
    }`,
    `uniform float uAge;
    ${TIMES}
    ${FIRE}
    void main() {
      vec3 color = shade(mix(vec3(.16, .12, .20), vec3(.40, .34, .42), uDay), normalize(vN), vP);
      gl_FragColor = vec4(color + fire(.74) * step(.55, vPick) * step(IMPACT, uAge) * .8, 1.);
    }`,
    uniforms,
  );
  group.add(
    eye,
    monster.root,
    ...beam,
    laser,
    wall,
    brood,
    rubble,
    createScorch(shared, uniforms),
    createParticles(
      shared,
      260,
      `${EYE_PLACE}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float head = (uAge - ${(SUN.call - 0.12).toFixed(2)}) / .42;
        float lag = s.x * s.x * .55;
        float at = head - lag;
        if (at < 0. || at > 1.) { color = vec4(0.); return; }
        vec3 from = ${glslVector(CASTER.clone().add(new Vector3(0.5, 2.2, -1)))};
        if (cameraPosition.z < ${CASTER.z.toFixed(1)}) from = cameraPosition + (vec4(.9 - narrowView() * 1.2, -.25 - narrowView() * .5, -2.6, 0.) * viewMatrix).xyz;
        p = mix(from, eyeAt(vec2(0.)), at * at);
        p += (s.yzw - .5) * (.12 + lag * 2.4) * smoothstep(0., .3, at);
        size = mix(.24, .06, lag / .55);
        color = vec4(mix(vec3(3.2, 2.4, 1.2), vec3(2.4, .7, .1), lag * 1.8), (1. - lag * 1.6) * uPower);
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      1500,
      `${TIMES}
      ${FIRE}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float a = s.x * 6.28318;
        if (uAge < IMPACT) {
          float life = fract(s.y + uAge * (.55 + s.w * .5));
          float r = mix(7.5, .8, life);
          p = vec3(cos(a + life * 1.4) * r, .45 + life * life * (2. + s.w * 7.), ${FOCUS.z.toFixed(1)} + sin(a + life * 1.4) * r);
          size = .06;
          color = vec4(vec3(2.6, .55, .10), life * smoothstep(LOCK - .3, LOCK + .2, uAge) * uPower * step(s.z, .35));
          return;
        }
        float t = uAge - IMPACT;
        if (s.z < .55) {
          float life = t / (.6 + s.w * 1.5);
          if (life > 1.) { color = vec4(0.); return; }
          float speed = 4. + s.y * 17.;
          float out_ = 1.8 + speed * (1. - exp(-t * 2.)) / 2.;
          p = vec3(cos(a) * out_, max(.42, .6 + t * (3. + s.w * 12.) - t * t * 6.), ${FOCUS.z.toFixed(1)} + sin(a) * out_);
          size = mix(.20, .05, life);
          color = vec4(fire(1. - life * .75), (1. - life * life) * uPower);
          return;
        }
        float birth = s.y * 1.6;
        float cycle = 2.4 + s.w * 2.2;
        float life = fract(max(t - birth, 0.) / cycle);
        float r = sqrt(fract(s.z * 31.7)) * 5.;
        p = vec3(cos(a) * r + sin(uTime * .9 + s.x * 30.) * .4, .4 + life * (3. + s.w * 5.), ${FOCUS.z.toFixed(1)} + sin(a) * r);
        size = mix(.13, .05, life);
        color = vec4(fire(.92 - life * .5), step(birth, t) * smoothstep(0., .1, life) * (1. - life) * uPower * mix(1., .45, smoothstep(2., 4.5, t)));
      }`,
      uniforms,
    ),
    createParticles(
      shared,
      260,
      `${TIMES}
      void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = uAge - FADE + .5 - s.y * 1.4;
        float life = t / (1.6 + s.w * 1.8);
        if (life < 0. || life > 1.) { color = vec4(0.); return; }
        float a = s.x * 6.28318;
        float r = sqrt(s.z) * 3.6;
        p = vec3(cos(a) * r + life * 1.2, .5 + life * (3. + s.w * 3.), ${FOCUS.z.toFixed(1)} + sin(a) * r);
        size = .25 + life * .6;
        color = vec4(vec3(.07, .05, .08) + uLightColor * .014, (1. - life) * smoothstep(0., .12, life) * .5 * uPower);
      }`,
      uniforms,
      "alpha",
    ),
  );

  return {
    group,
    duration: SUN.duration,
    stillAge: SUN.impact + 0.42,
    update(age, power, out) {
      const struck = age >= SUN.impact;
      const clock = struck ? Math.max(SUN.impact, age - SUN.freeze) : age;
      const after = clock - SUN.impact;
      const frozen = struck && after <= 0;
      const dread = ramp(clock, SUN.call + 0.1, SUN.open + 0.35);
      const calm = ramp(clock, SUN.fade + 0.1, SUN.fade + 1.5);
      const locked = ramp(clock, SUN.lock - 0.06, SUN.lock + 0.04);
      const spent = ramp(clock, SUN.fade - 0.25, SUN.fade + 0.3);
      const live = struck && !frozen ? overshoot(after / 0.14) * (1 - spent) : 0;

      uniforms.uAge!.value = clock;
      uniforms.uPower!.value = power;
      uniforms.uDread!.value = dread * (1 - calm) * power;
      uniforms.uOpen!.value = ramp(clock, SUN.open, SUN.open + 0.28) * (1 + locked * 0.12) * (1 - ramp(clock, SUN.fade, SUN.fade + 0.45));
      uniforms.uRage!.value = struck ? 1 - spent * 0.8 : locked * 0.12;
      const search = -0.3 * ramp(clock, SUN.open + 0.24, SUN.open + 0.32) + 0.58 * ramp(clock, SUN.open + 0.5, SUN.open + 0.57);
      gaze.set(search * (1 - locked), -0.13 * locked);
      uniforms.uAim!.value = struck ? 0 : ramp(clock, SUN.lock, SUN.lock + 0.12) * power;
      uniforms.uBeam!.value = Math.min(1, live) * (0.88 + Math.sin(age * 83) * 0.12) * power;
      uniforms.uBurn!.value = 0.4 * ramp(after, 0.12, 0.7) * (struck ? 1 : 0);
      uniforms.uWall!.value = Math.exp(-Math.max(0, after - 0.15) * 3) * power;

      monster.pose(clock, after);
      monster.root.scale.setScalar(Math.max(0.001, power));
      const width = Math.max(0.001, live);
      for (const layer of beam) {
        layer.visible = live > 0.002;
        layer.scale.set(width, 1, width);
      }
      laser.visible = !struck && locked > 0;
      wall.visible = after > 0 && after < 1.5;
      const front = 3 + 24 * (1 - Math.exp(-Math.max(0, after) * 1.5));
      wall.scale.set(front, 3.6 * Math.exp(-Math.max(0, after) * 1.1), front);
      rubble.visible = clock > SUN.lock && after < 3.4;
      brood.visible = after < 0.8;

      out.shockPos.set(FOCUS.x, 3.6, FOCUS.z);
      out.rift = 0.35 * dread * (1 - calm);
      if (!struck) {
        const beatAge = (clock * (1.5 + clock * 0.9)) % 1;
        const pulse = Math.exp(-beatAge * 5) * dread * (1 - locked);
        out.mood.lerp(DREAD, dread);
        out.lightPos.set(FOCUS.x, 8, FOCUS.z - 5);
        out.lightColor.copy(CALLED);
        out.lightPower = 1.2 + dread * 5 + pulse * 2 + locked * 4;
        out.dim = dread * (0.5 + locked * 0.42);
        out.push = dread * 0.35 + locked * 0.9 * ramp(clock, SUN.lock, SUN.impact);
        out.zoom = pulse * 0.006 + ramp(clock, SUN.lock, SUN.impact) * 0.05;
        out.shake = pulse * 0.08 + ramp(clock, SUN.lock + 0.1, SUN.impact) ** 2 * 0.2;
        out.wind = 0.15 + dread * 0.5 - locked * 0.6;
        out.pace = 1 - locked * 0.75;
        out.cast = ramp(clock, SUN.call - 0.35, SUN.call);
        return;
      }
      if (frozen) {
        out.mood.copy(BLAZE);
        out.lightColor.copy(WHITE_HOT);
        out.lightPower = 30;
        out.impact = 1;
        out.push = 1.25;
        out.zoom = 0.05;
        out.pace = 0;
        out.cast = 1;
        return;
      }
      const hit = Math.exp(-after * 4);
      out.mood.copy(BLAZE).lerp(CALM, calm);
      out.lightPos.set(FOCUS.x, 4.2 - calm * 1.6, FOCUS.z);
      out.lightColor.copy(EMBER).lerp(WHITE_HOT, 0.75 * (1 - spent));
      out.lightPower = 3.4 + live * (9 + Math.sin(age * 47) * 1.5) + hit * 8;
      out.cast = 1 - ramp(clock, SUN.fade - 0.4, SUN.fade + 0.2);
      out.brace = Math.exp(-after * 2.4);
      out.shake = Math.max(hit * 1.25, live * 0.26);
      out.flash = 0.34 * Math.exp(-after * 9);
      out.dim = 0.3 * (1 - spent);
      out.push = 1.25 * (1 - ramp(after, 0, 0.12)) - 1.7 * ramp(after, 0, 0.12) * Math.exp(-after * 1.5);
      out.zoom = -0.07 * Math.exp(-after * 2.4);
      out.roll = 0.045 * Math.exp(-after * 3) * Math.cos(after * 14);
      out.wind = 0.3 + 2 * Math.exp(-after * 1.5);
      out.blast = after < 1.7 ? after * 17 : -100;
      out.shockRadius = after * 1.05;
      out.shockPower = 1.1 * Math.exp(-after * 2.8);
      out.quakeRadius = 30 * (1 - Math.exp(-after * 1.7));
      out.quakePower = 1.6 * Math.exp(-after * 1.4);
      out.pace = 0.35 + 0.65 * ramp(after, 0.15, 0.8);
    },
  };
}
