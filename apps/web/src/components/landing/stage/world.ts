import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";

import {
  CASTER,
  castShadows,
  clamp01,
  createMaterial,
  createParticles,
  DAIS_TOP,
  FOCUS,
  overshoot,
  randomFrom,
  type SharedUniforms,
  type SpellOutput,
} from "./shared";

const GROUND = `
vec3 groundAlbedo(vec3 p) {
  float patches = fbm(p.xz * .22);
  vec3 grass = mix(vec3(.030, .100, .115), vec3(.075, .190, .165), smoothstep(.3, .7, patches));
  grass = mix(grass, vec3(.15, .12, .20), smoothstep(.62, .8, fbm(p.xz * .5 + 9.)) * .7);
  vec3 meadow = mix(vec3(.10, .27, .10), vec3(.30, .47, .13), smoothstep(.3, .7, patches));
  meadow = mix(meadow, vec3(.50, .40, .56), smoothstep(.62, .8, fbm(p.xz * .5 + 9.)) * .55);
  grass = mix(grass, meadow, uDay);
  float frost = 1. - smoothstep(uFrost - 1.6, uFrost, length(p.xz - vec2(0., -12.)) + noise2(p.xz * 1.6) * 1.6);
  return mix(grass, mix(vec3(.22, .42, .56), vec3(.62, .84, 1.), uDay) * (.7 + .5 * noise2(p.xz * 3.)), frost * step(.01, uFrost));
}
`;

function groundHeight(x: number, z: number) {
  const arena = Math.hypot(x, z + 12);
  const lift = clamp01((arena - 15) / 26);
  const waves = Math.sin(x * 0.17 + 1.3) * Math.cos(z * 0.13) * 1.6 + Math.sin(x * 0.07 - z * 0.09) * 2.4 + 1.4;
  const path = clamp01(Math.abs(x) / 9);
  return waves * lift * (z > -12 ? path : 1);
}

function createSky(shared: SharedUniforms) {
  const material = createMaterial(shared, {
    side: BackSide,
    depthTest: false,
    vertex: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 clip = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.);
        gl_Position = clip.xyww;
      }
    `,
    fragment: `
      varying vec3 vDir;
      float ridge(float a, float scale, float seed) {
        float n = 0., amp = .6;
        for (int i = 0; i < 4; i++) {
          n += amp * (1. - abs(noise3(vec3(sin(a), cos(a), 0.) * scale + seed) * 2. - 1.));
          scale *= 2.1; amp *= .46;
        }
        return n;
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.);
        vec3 glow = mix(vec3(.10, .065, .22), uMood, .55) * .62;
        vec3 color = mix(glow, vec3(.022, .017, .062), smoothstep(-.02, .27, up));
        color = mix(color, vec3(.005, .005, .015), smoothstep(.18, .75, up));

        vec2 polar = vec2(atan(d.x, -d.z), asin(clamp(d.y, -1., 1.)));
        vec2 cell = polar * 46.;
        vec2 id = floor(cell);
        float pick = hash21(id);
        vec2 offset = vec2(hash21(id + 3.1), hash21(id + 7.7)) * .7 + .15;
        float star = step(length(fract(cell) - offset), .09 + .07 * step(.985, pick)) * step(.86, pick);
        float twinkle = .55 + .45 * sin(uTime * (1. + pick * 3.) + pick * 90.);
        float band = smoothstep(.35, .75, fbm3(vec3(sin(polar.x) * 2.4, polar.y * 5. + sin(polar.x) * 2.2, cos(polar.x) * 2.4) * 1.2));
        color += band * vec3(.030, .020, .075) * smoothstep(.08, .5, up);
        color += star * twinkle * (1. - uDay) * mix(vec3(.65, .7, 1.), vec3(1., .85, .7), hash21(id + 1.)) * smoothstep(.03, .25, up) * 1.1;

        float fall = mod(uTime, 8.);
        float omen = floor(uTime / 8.);
        vec2 heading = normalize(vec2(-1., -.42));
        vec2 tail = polar - vec2(hash11(omen) * 1.5 - .5, .40 + hash11(omen + 9.) * .22) - heading * fall * 1.25;
        float behind = -dot(tail, heading);
        float streak = step(abs(dot(tail, vec2(-heading.y, heading.x))), .0032) * step(0., behind) * smoothstep(.26, 0., behind);
        color += streak * smoothstep(.75, .35, fall) * (1. - uDay) * vec3(1.1, 1.2, 1.7);

        vec3 morning = mix(vec3(.96, .86, .86), vec3(.34, .60, 1.06), smoothstep(-.02, .26, up));
        morning = mix(morning, vec3(.11, .29, .80), smoothstep(.16, .80, up));
        morning = mix(morning, uMood * 1.4, .08 + uStorm * .30) * (1. - uStorm * .30);
        color = mix(color, morning, uDay);
        float dusk = 4. * uDay * (1. - uDay);
        color = mix(color, mix(vec3(1.35, .42, .20), vec3(.42, .16, .48), smoothstep(0., .34, up)), dusk * .8 * smoothstep(.62, .0, up));

        vec3 m = normalize(vec3(.225, .285 - uDay * .8, -1.));
        vec3 right = normalize(cross(vec3(0., 1., 0.), m));
        vec3 top = cross(m, right);
        float angle = acos(clamp(dot(d, m), -1., 1.));
        float radius = .118;
        vec2 q = vec2(dot(d, right), dot(d, top)) / radius;
        float disc = step(dot(q, q), 1.) * step(0., dot(d, m));
        float craters = fbm(q * 2.3 + 4.) * .7 + noise2(q * 6. + 2.) * .3;
        float terminator = smoothstep(1.25, -.2, length(q - vec2(-.38, .32)));
        vec3 moon = mix(vec3(.40, .35, .62), vec3(.92, .86, 1.10), smoothstep(.34, .58, craters)) * mix(.10, 1.0, terminator);
        color += vec3(.42, .36, .85) * exp(-angle * 7.5) * .30 * (1. - uDay);

        vec3 s = normalize(vec3(.225, .295 - (1. - uDay) * .8, -1.));
        float sunAngle = acos(clamp(dot(d, s), -1., 1.));
        vec3 sunRight = normalize(cross(vec3(0., 1., 0.), s));
        vec2 ray = vec2(dot(d, sunRight), dot(d, cross(s, sunRight)));
        float beams = step(.5, fract(atan(ray.y, ray.x) / 6.28318 * 12. + uTime * .02));
        float sunny = smoothstep(0., .3, uDay) * (1. - uStorm * .7);
        color += vec3(1.1, .80, .42) * exp(-sunAngle * 6.) * .42 * sunny;
        color += vec3(1.1, .85, .50) * beams * smoothstep(.34, .10, sunAngle) * .10 * sunny;
        color = mix(color, vec3(1.75, 1.45, .92), step(sunAngle, .128) * .45 * sunny * (1. - uStorm));
        color = mix(color, vec3(3.0, 2.5, 1.55), step(sunAngle, .096) * smoothstep(0., .2, uDay) * (1. - uStorm * .45));

        vec2 sheet = d.xz / (up + .16) * 1.15 + vec2(uTime * .012 + uDay * 2.2, 0.);
        float warp = fbm(sheet * .8 + uTime * .006);
        float cloud = fbm(sheet * 1.3 + warp * 1.7);
        float mask = smoothstep(.46, .74, cloud) * smoothstep(.02, .16, up) * smoothstep(1., .35, up);
        vec3 focusDir = normalize(vec3(0., 26., -12.) - cameraPosition);
        float hole = smoothstep(.55, .12, acos(clamp(dot(d, focusDir), -1., 1.))) * uRift;
        color = mix(color, moon, disc);
        float lit = exp(-angle * 3.4);
        vec3 cloudColor = mix(vec3(.017, .014, .046), vec3(.30, .25, .62), lit * smoothstep(.85, .48, cloud));
        cloudColor += uMood * .10 * smoothstep(.4, .0, up);
        vec3 fluff = mix(vec3(.66, .70, .92), vec3(1.86, 1.78, 1.74), smoothstep(.86, .56, cloud));
        fluff = mix(fluff, uMood * 1.1 + .10, uStorm * .30) * (1. - uStorm * .32);
        cloudColor = mix(cloudColor, fluff, uDay) + vec3(.9, .30, .14) * dusk * .5;
        color = mix(color, cloudColor, mask * (1. - hole) * mix(.9, .62, disc));
        color += uMood * hole * (.6 + 1.3 * smoothstep(.45, .75, fbm(sheet * 3. - uTime * .3)));

        float far = .035 + .125 * ridge(polar.x, 1.7, 4.);
        float near = -.02 + .105 * ridge(polar.x, 2.6, 19.);
        float dim = 1. - uStorm * .28;
        vec3 farHill = mix(glow * .8, vec3(.020, .016, .055), smoothstep(-.01, .15, d.y));
        farHill = mix(farHill, mix(vec3(.60, .70, .92), vec3(.34, .46, .78), smoothstep(-.01, .15, d.y)) * dim, uDay);
        vec3 nearHill = mix(glow * .55, vec3(.010, .009, .028), smoothstep(-.02, .08, d.y));
        nearHill = mix(nearHill, mix(vec3(.42, .60, .62), vec3(.16, .34, .40), smoothstep(-.02, .08, d.y)) * dim, uDay);
        color = mix(color, farHill, step(d.y, far));
        color = mix(color, nearHill, step(d.y, near));
        gl_FragColor = vec4(color, 0.);
      }
    `,
  });
  const sky = new Mesh(new SphereGeometry(10, 24, 16), material);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  material.depthWrite = false;
  return sky;
}

function createTerrain(shared: SharedUniforms) {
  const geometry = new PlaneGeometry(150, 150, 130, 130).rotateX(-Math.PI / 2).translate(0, 0, -20);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) position.setY(i, groundHeight(position.getX(i), position.getZ(i)));
  geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    createMaterial(shared, {
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        ${GROUND}
        void main() {
          vec3 n = normalize(vN + vec3(noise2(vP.xz * 2.) - .5, 0., noise2(vP.zx * 2. + 5.) - .5) * .35);
          float wave = ripple(vP.xz);
          gl_FragColor = vec4(fogged(shade(groundAlbedo(vP), n, vP) * (1. + wave * uDay) + uGlyph * wave * .8, vP), .5);
        }
      `,
    }),
  );
}

function createDais(shared: SharedUniforms) {
  const material = createMaterial(shared, {
    fragment: `
      varying vec3 vP;
      varying vec3 vN;
      float line(float d, float w) { return smoothstep(w, w * .35, abs(d)); }
      float segment(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a, ba = b - a;
        return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.));
      }
      void main() {
        vec2 q = vP.xz - vec2(0., -12.);
        float r = length(q);
        float a = atan(q.y, q.x);
        float ring = floor(r / 1.55);
        float count = 6. + ring * 6.;
        float along = (a / 6.28318 + .5) * count + hash11(ring) * 5.;
        float tile = hash21(vec2(floor(along), ring));
        float joint = min(min(fract(along), 1. - fract(along)) * r * 6.28 / count, min(mod(r, 1.55), 1.55 - mod(r, 1.55)));
        vec3 albedo = mix(vec3(.22, .205, .32), vec3(.62, .57, .62), uDay) * (.68 + .5 * tile) * (.8 + .4 * noise2(q * 4.));
        albedo *= mix(.38, 1., smoothstep(.02, .10, joint));
        float frost = (1. - smoothstep(uFrost - 1.6, uFrost, r + noise2(q * 1.6) * 1.6)) * step(.01, uFrost);
        albedo = mix(albedo, vec3(.24, .46, .62) * (.6 + .6 * noise2(q * 3.)), frost * .85);
        vec3 color = shade(albedo, normalize(vN), vP);

        float top = step(.9, vN.y);
        float glyph = line(r - 8.1, .085) + line(r - 6.5, .085) + line(r - 2.1, .075);
        vec2 p0 = vec2(0., -6.5), p1 = vec2(5.629, 3.25), p2 = vec2(-5.629, 3.25);
        glyph += line(min(min(segment(q, p0, p1), segment(q, p1, p2)), segment(q, p2, p0)), .08);
        float nodes = min(min(length(q - p0), length(q - p1)), length(q - p2));
        glyph += line(nodes - .72, .085) + smoothstep(.34, .22, nodes);
        float tick = floor((a / 6.28318 + .5) * 72.);
        float tickLine = step(fract((a / 6.28318 + .5) * 72.), .34) * step(6.8, r) * step(r, 7.05 + .75 * hash11(tick));
        glyph += tickLine * step(.3, hash11(tick + 40.));
        float flow = .62 + .38 * sin(uTime * 1.6 - r * .9 + a * 2.);
        float lit = clamp(glyph, 0., 1.) * top;
        vec2 near = vP.xz - uTouch.xy;
        float wake = 1. + uTouch.z * 2.2 * exp(-dot(near, near) * .16);
        color = color * (1. - lit * uDay * .85) + uGlyph * lit * flow * wake * mix(5.5, 2.1, uDay);
        float wave = ripple(vP.xz) * top;
        color = color * (1. + wave * uDay * .8) + uGlyph * wave * mix(3., 1.2, uDay);
        gl_FragColor = vec4(fogged(color, vP), 1.);
      }
    `,
  });
  const group = new Group();
  const disc = new Mesh(new CylinderGeometry(8.7, 8.7, DAIS_TOP, 48), material);
  disc.position.set(FOCUS.x, DAIS_TOP / 2, FOCUS.z);
  const step = new Mesh(new CylinderGeometry(9.6, 9.7, 0.18, 48), material);
  step.position.set(FOCUS.x, 0.09, FOCUS.z);
  group.add(disc, step);
  return group;
}

function jitter(geometry: BufferGeometry, amount: number, seed: number) {
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const random = randomFrom(Math.round((x * 73.1 + y * 179.3 + z * 283.7) * 100) + seed);
    position.setXYZ(i, x + (random() - 0.5) * amount, y + (random() - 0.5) * amount, z + (random() - 0.5) * amount);
  }
  return geometry;
}

export const FACE_NORMAL = `
vec3 faceNormal(vec3 p) {
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  return dot(n, cameraPosition - p) < 0. ? -n : n;
}
`;

const INSTANCED_VERTEX = `
varying vec3 vP;
varying vec3 vL;
varying float vSeed;
void main() {
  vL = position;
  vSeed = hash31(instanceMatrix[3].xyz);
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.);
  vP = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

function createStones(shared: SharedUniforms) {
  const monolithMaterial = createMaterial(shared, {
    vertex: INSTANCED_VERTEX,
    fragment: `
      varying vec3 vP;
      varying vec3 vL;
      varying float vSeed;
      ${FACE_NORMAL}
      void main() {
        vec3 albedo = mix(vec3(.215, .20, .31), vec3(.56, .52, .60), uDay) * (.7 + .55 * noise3(vP * 1.4));
        albedo = mix(albedo, mix(vec3(.10, .20, .18), vec3(.20, .38, .14), uDay), smoothstep(.55, .75, noise3(vP * .9 + 4.)) * .7);
        vec3 color = shade(albedo, faceNormal(vP), vP);
        float groove = step(abs(vL.x), .045) * step(-.18, vL.y) * step(vL.y, .30);
        float notch = step(abs(vL.x), .19) * step(abs(fract(vL.y * 6. + vSeed) - .5), .16) * step(-.1, vL.y) * step(vL.y, .26) * step(.35, hash11(floor(vL.y * 6. + vSeed) + vSeed * 20.));
        float rune = max(groove, notch);
        color = color * (1. - rune * uDay * .85) + uGlyph * rune * (.8 + .5 * sin(uTime * 1.4 + vSeed * 20.)) * mix(5., 2.1, uDay);
        gl_FragColor = vec4(fogged(color, vP), 1.);
      }
    `,
  });
  const random = randomFrom(11);
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const count = 11;
  const monoliths = new InstancedMesh(jitter(new BoxGeometry(1, 1, 0.55, 2, 4, 2), 0.16, 3), monolithMaterial, count);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + 0.28;
    const height = 2.6 + random() * 2.4;
    const x = FOCUS.x + Math.cos(angle) * 12.2;
    const z = FOCUS.z + Math.sin(angle) * 12.2;
    const scale = Math.sin(angle) > 0.72 ? 0 : 1;
    quaternion.setFromAxisAngle(up, Math.PI / 2 - angle + (random() - 0.5) * 0.4);
    matrix.compose(new Vector3(x, height * 0.42, z), quaternion, new Vector3(1.25 * scale, height * scale, 1.2 * scale));
    monoliths.setMatrixAt(i, matrix);
  }
  const rocks = new InstancedMesh(jitter(new DodecahedronGeometry(1, 0), 0.3, 9), monolithMaterial, 70);
  for (let i = 0; i < 70; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 11 + random() * 32;
    const x = Math.cos(angle) * radius;
    const z = FOCUS.z + Math.sin(angle) * radius;
    const size = Math.abs(x) < 6 && z > -3 ? 0 : 0.15 + random() * random() * 1.5;
    quaternion.setFromAxisAngle(up, random() * 6);
    matrix.compose(new Vector3(x, groundHeight(x, z) + size * 0.2, z), quaternion, new Vector3(size * 1.3, size, size));
    rocks.setMatrixAt(i, matrix);
  }
  const perch = new Mesh(
    jitter(new CylinderGeometry(1.7, 2.5, 0.9, 11, 2), 0.35, 5),
    createMaterial(shared, {
      fragment: `
        varying vec3 vP;
        ${FACE_NORMAL}
        void main() {
          vec3 n = faceNormal(vP);
          vec3 albedo = mix(mix(vec3(.20, .185, .29), vec3(.54, .50, .58), uDay), mix(vec3(.085, .185, .165), vec3(.24, .42, .13), uDay), smoothstep(.75, .95, n.y) * .8) * (.7 + .5 * noise3(vP * 2.));
          gl_FragColor = vec4(fogged(shade(albedo, n, vP), vP), 1.);
        }
      `,
    }),
  );
  perch.position.set(CASTER.x, 0.12, CASTER.z);
  const group = new Group();
  monoliths.frustumCulled = false;
  rocks.frustumCulled = false;
  group.add(monoliths, rocks, perch);
  return group;
}

function createGrass(shared: SharedUniforms, count: number) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.32, 0.55, 0, 0.32, 0.55, 0, 0, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
  const roots = new Float32Array(count * 4);
  const random = randomFrom(77);
  let placed = 0;
  while (placed < count) {
    const spread = Math.pow(random(), 0.62) * 46;
    const angle = random() * Math.PI * 2;
    const x = Math.cos(angle) * spread;
    const z = -8 + Math.sin(angle) * spread;
    if (Math.hypot(x, z + 12) < 9.9 || Math.hypot(x, z - CASTER.z) < 1.9) continue;
    roots.set([x, groundHeight(x, z), z, random()], placed * 4);
    placed++;
  }
  geometry.setAttribute("root", new InstancedBufferAttribute(roots, 4));
  geometry.instanceCount = count;
  const mesh = new Mesh(
    geometry,
    createMaterial(shared, {
      vertex: `
        attribute vec4 root;
        varying vec3 vP;
        varying float vTip;
        varying float vSeed;
        void main() {
          vec3 base = root.xyz;
          float height = .32 + root.w * .55 + smoothstep(.55, .8, fbm(base.xz * .3)) * .4;
          float gust = noise2(base.xz * .16 - vec2(uTime * .9, uTime * .35));
          vec2 lean = vec2(.7, .25) * (gust * .75 + .12 * sin(uTime * 3. + root.w * 20.));
          vec2 away = base.xz - uWind.xz;
          float reach = length(away) + .001;
          vec2 swirl = vec2(-away.y, away.x) / reach;
          lean += (swirl - away / reach * .5) * uWind.w * exp(-reach * .045);
          float front = reach - uBlast;
          lean += away / reach * 1.9 * exp(-front * front * .22);
          vec2 touch = base.xz - uTouch.xy;
          float brush = exp(-dot(touch, touch) * .42) * uTouch.z;
          lean += (touch / (length(touch) + .2) * 1.1 + uTouchMove) * brush;
          vec2 rippled = base.xz - uRipple.xy;
          float crest = length(rippled) - uRipple.z;
          lean += rippled / (length(rippled) + .2) * 1.5 * exp(-crest * crest * .6) * uRipple.w;
          lean += rippled / (length(rippled) + .2) * smoothstep(0., -5., crest) * uRipple.w * .55;
          float bend = position.y * position.y;
          vec3 side = normalize(cross(vec3(0., 1., 0.), cameraPosition - base));
          vec3 p = base + side * position.x * (.075 + .02 * reach * .1) + vec3(0., position.y * height, 0.);
          p.xz += lean * bend * height;
          p.y -= dot(lean, lean) * bend * height * .22;
          vP = p;
          vTip = position.y;
          vSeed = root.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }
      `,
      fragment: `
        varying vec3 vP;
        varying float vTip;
        varying float vSeed;
        ${GROUND}
        void main() {
          vec3 albedo = groundAlbedo(vP) * mix(.8, 1.75, vTip * vTip);
          vec3 color = shade(albedo, normalize(vec3(.1, 1., .1)), vP);
          float flower = step(mix(.982, .945, uDay), vSeed) * step(.72, vTip);
          vec3 bloom = mix(mix(vec3(.65, .5, 1.1), vec3(1.05, .95, 1.15), uDay), mix(vec3(.3, .95, 1.1), vec3(1.25, .62, .16), uDay), step(mix(.991, .972, uDay), vSeed));
          color *= 1. + ripple(vP.xz) * vTip * mix(1.6, .9, uDay);
          color = mix(color, bloom * mix(1., 1. - uStorm * .4, uDay), flower);
          gl_FragColor = vec4(fogged(color, vP), .5);
        }
      `,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

type Pose = Pick<SpellOutput, "cast" | "thrust" | "brace">;

interface Caster {
  readonly group: Group;
  update(time: number, pose: Pose, lid: number, gaze: Vector2): void;
}

const NECK = 1.2;
const SKIN = new Color("#de8d5d");
const INK = new Color("#100d1b");

interface Lock {
  readonly way: readonly [number, number, number];
  readonly length: number;
  readonly width: number;
  readonly droop: number;
}

const HAIR_LOCKS: readonly Lock[] = [
  { way: [0.08, 1, -0.05], length: 0.72, width: 0.4, droop: 0 },
  { way: [0, 0.45, 0.8], length: 0.7, width: 0.46, droop: 0.42 },
  { way: [0, -0.35, 0.7], length: 0.66, width: 0.4, droop: 0.2 },
  { way: [0, 0.5, -0.8], length: 0.66, width: 0.36, droop: 0.2 },
  ...[-1, 1].flatMap((side): Lock[] => [
    { way: [side * 0.55, 0.9, 0], length: 0.78, width: 0.4, droop: 0.06 },
    { way: [side, 0.52, 0.05], length: 0.98, width: 0.42, droop: 0.24 },
    { way: [side, 0.2, 0.12], length: 1.2, width: 0.4, droop: 0.36 },
    { way: [side * 0.9, -0.12, 0.3], length: 0.86, width: 0.36, droop: 0.24 },
    { way: [side * 0.55, 0.3, 0.75], length: 0.72, width: 0.44, droop: 0.4 },
    { way: [side * 0.42, -0.4, 0.6], length: 0.7, width: 0.38, droop: 0.18 },
    { way: [side * 0.5, 0.5, -0.72], length: 0.66, width: 0.32, droop: 0.22 },
    { way: [side * 0.66, -0.3, -0.5], length: 0.7, width: 0.12, droop: 0.3 },
  ]),
];

function lockGeometry({ way, length, width, droop }: Lock) {
  const geometry = new ConeGeometry(width, length, 6, 4).translate(0, length / 2, 0);
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...way).normalize()));
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const reach = Math.hypot(position.getX(i), position.getY(i), position.getZ(i)) / length;
    position.setY(i, position.getY(i) - droop * reach * reach);
  }
  return geometry;
}

function createHair(shared: SharedUniforms, solid: (color: Color, glow: number) => Material) {
  const material = createMaterial(shared, {
    fragment: `
      varying vec3 vP;
      ${FACE_NORMAL}
      void main() {
        if (uGhost > .5 && hash21(floor(gl_FragCoord.xy)) > .5) discard;
        vec3 n = faceNormal(vP);
        vec3 lock = mix(vec3(.74, .68, .84), vec3(1., .95, .87), step(-.12, n.y + n.x * .3));
        gl_FragColor = vec4(shade(lock, n, vP) * 1.34, 1.);
      }
    `,
  });
  const hair = new Group();
  hair.position.set(0, 1.58 - NECK, -0.04);
  const cap = new Mesh(new IcosahedronGeometry(0.5, 1), material);
  cap.position.set(0, 0.06, 0.06);
  cap.scale.set(1.14, 0.84, 0.98);
  hair.add(cap);
  for (const lock of HAIR_LOCKS) hair.add(new Mesh(lockGeometry(lock), material));
  const skin = solid(SKIN, 0);
  const ink = solid(INK, 0);
  for (const side of [-1, 1]) {
    const ear = new Mesh(new ConeGeometry(0.1, 0.36, 4).translate(0, 0.18, 0), skin);
    ear.position.set(side * 0.32, -0.14, -0.1);
    ear.rotation.z = side * -1.25;
    const brow = new Mesh(new BoxGeometry(0.2, 0.05, 0.05), ink);
    brow.position.set(side * 0.16, 0.0, -0.49);
    brow.rotation.z = side * 0.3;
    hair.add(ear, brow);
  }
  const smirk = new Mesh(new BoxGeometry(0.16, 0.035, 0.05), ink);
  smirk.position.set(0.05, -0.3, -0.46);
  smirk.rotation.z = -0.15;
  hair.add(smirk);
  return hair;
}

function createCaster(shared: SharedUniforms): Caster {
  const group = new Group();
  group.position.copy(CASTER);
  const cloth = (part: "cloak" | "hood" | "sleeve") =>
    createMaterial(shared, {
      vertex: `
        varying vec3 vP;
        varying vec3 vL;
        varying vec3 vN;
        void main() {
          vec3 p = position;
          float a = atan(p.x, p.z);
          ${
            part === "cloak"
              ? `float drop = 1. - clamp(p.y / 1.42, 0., 1.);
                 p.xz *= 1. + .11 * sin(a * 7. + 1.) * drop;
                 float flap = drop * drop * (.5 + uWind.w * .5);
                 p.x += flap * (.30 * sin(uTime * 2.3 + p.y * 3.4) + .24);
                 p.z += flap * (.22 * sin(uTime * 1.9 + p.y * 2.6 + a) + .18);`
              : ""
          }
          ${
            part === "hood"
              ? `float down = smoothstep(.35, .62, uDay);
                 p.y *= mix(1., .20, down);
                 p.xz *= mix(1., 1.16, down);
                 float k = clamp((p.y - .42) / .85, 0., 1.) * (1. - down);
                 p.x -= k * k * .62 + .05 * sin(uTime * 2.1) * k;
                 p.y -= k * k * k * .42;
                 p.z += k * k * .22;`
              : ""
          }
          vL = position;
          vec4 world = modelMatrix * vec4(p, 1.);
          vP = world.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        varying vec3 vP;
        varying vec3 vL;
        varying vec3 vN;
        void main() {
          vec3 view = normalize(cameraPosition - vP);
          vec3 n = normalize(vN);
          if (dot(n, view) < 0.) n = -n;
          float a = atan(vL.x, vL.z);
          float fold = smoothstep(-.9, 1.1, sin(a * 7. + 1. + vL.y * .8) + sin(a * 3. - vL.y * 2.) * .6);
          vec3 albedo = mix(mix(vec3(.13, .07, .25), vec3(.26, .15, .45), fold), mix(vec3(.17, .035, .125), vec3(.42, .11, .32), fold), uDay);
          ${part === "cloak" ? "albedo = mix(albedo, vec3(.72, .56, .98), step(vL.y, .085));" : ""}
          ${part === "hood" ? "albedo = mix(albedo, vec3(.72, .56, .98), step(vL.y, .07));" : ""}
          ${part === "sleeve" ? "albedo = mix(albedo, vec3(.72, .56, .98), step(vL.y, -.24));" : ""}
          vec3 color = shade(albedo, n, vP);
          float rim = smoothstep(.52, .86, 1. - max(dot(n, view), 0.));
          color += rim * (mix(vec3(.30, .23, .56), vec3(.34, .20, .34), uDay) + uLightColor * .12);
          float ghost = uGhost;
          if (ghost > .01) {
            float shimmer = step(.5 + .3 * sin(vP.y * 9. - uTime * 5.), hash21(floor(gl_FragCoord.xy)) );
            if (shimmer * ghost > .42) discard;
            color = mix(color, vec3(.12, .55, .72) + rim * vec3(.5, 1.6, 2.), ghost * .8);
          }
          gl_FragColor = vec4(color, 1.);
        }
      `,
    });
  const solid = (color: Color, glow: number, day = color) =>
    createMaterial(shared, {
      uniforms: { uColor: { value: color }, uDayColor: { value: day }, uGlow: { value: glow }, uSkin: { value: day === SKIN ? 0.5 : 0 } },
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        uniform vec3 uColor;
        uniform vec3 uDayColor;
        uniform float uGlow;
        uniform float uSkin;
        void main() {
          vec3 paint = mix(uColor, uDayColor, smoothstep(.35, .65, uDay));
          if (uGhost > .5 && uGlow < .5 && hash21(floor(gl_FragCoord.xy)) > .5) discard;
          gl_FragColor = vec4(mix(shade(paint, normalize(vN), vP), paint * 1.6, max(uGlow, uSkin * uDay)), 1.);
        }
      `,
    });

  const cloakProfile = [0.98, 0.93, 0.8, 0.68, 0.58, 0.5, 0.44, 0.4, 0.34, 0.2].map(
    (radius, i) => new Vector2(radius * 0.86, (i / 9) * 1.42),
  );
  const cloak = new Mesh(new LatheGeometry(cloakProfile, 28), cloth("cloak"));
  const hoodProfile = [0.5, 0.52, 0.49, 0.44, 0.37, 0.29, 0.21, 0.13, 0.05, 0.001].map(
    (radius, i) => new Vector2(radius, (i / 9) * 1.22),
  );
  const hood = new Mesh(new LatheGeometry(hoodProfile, 20), cloth("hood"));
  hood.position.y = 1.16 - NECK;
  const face = new Mesh(new SphereGeometry(0.4, 12, 10), solid(new Color("#07050d"), 0, SKIN));
  face.position.set(0, 1.46 - NECK, -0.16);
  face.scale.set(0.92, 0.82, 1);
  const eyes = new Group();
  eyes.position.y = 1.47 - NECK;
  for (const x of [-0.15, 0.15]) {
    const eye = new Mesh(new BoxGeometry(0.105, 0.15, 0.05), solid(new Color("#dffbff"), 1));
    eye.position.set(x, 0, -0.545);
    eyes.add(eye);
  }

  const arms = [-1, 1].map((side) => {
    const arm = new Group();
    arm.position.set(side * 0.36, 1.18, -0.1);
    const sleeve = new Mesh(new CylinderGeometry(0.1, 0.23, 0.66, 10, 1, true), cloth("sleeve"));
    sleeve.position.y = -0.3;
    const glove = new Mesh(new BoxGeometry(0.15, 0.17, 0.15), solid(new Color("#e8e6ef"), 0, SKIN));
    glove.position.y = -0.68;
    arm.add(sleeve, glove);
    group.add(arm);
    return { arm, side };
  });

  const laptop = new Group();
  laptop.position.set(0, 0.92, -0.78);
  const base = new Mesh(new BoxGeometry(0.92, 0.05, 0.58), solid(new Color("#cfc8d6"), 0));
  const lid = new Group();
  lid.position.set(0, 0.03, -0.29);
  const shell = new Mesh(
    new BoxGeometry(0.92, 0.6, 0.045),
    createMaterial(shared, {
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        varying vec2 vUv;
        void main() {
          vec3 color = shade(mix(vec3(.72, .69, .76), vec3(.075, .068, .10), uDay), normalize(vN), vP);
          if (vN.z < -.2 || vN.y > .4) {
            vec2 g = floor(vUv * vec2(18., 12.));
            float x = g.x - 5., y = g.y - 3.;
            float chevron = step(0., x) * step(x, 3.) * step(0., y) * step(y, 6.) * step(abs(abs(y - 3.) + x - 3.), .6);
            float cursor = step(9., g.x) * step(g.x, 12.) * step(3., g.y) * step(g.y, 3.);
            color = mix(color, mix(vec3(.03, .025, .06), vec3(1.6), uDay), max(chevron, cursor) * step(abs(vN.x), .5));
          }
          if (vN.z > .2) color = vec3(.55, .75, 1.15) * (.7 + .3 * step(.5, fract(vUv.y * 9.)));
          gl_FragColor = vec4(color, 1.);
        }
      `,
    }),
  );
  shell.position.y = 0.3;
  lid.add(shell);
  laptop.add(base, lid);
  const hair = createHair(shared, solid);
  const head = new Group();
  head.position.y = NECK;
  head.rotation.order = "YXZ";
  head.add(hood, face, eyes, hair);
  group.add(cloak, head, laptop);

  return {
    group,
    update(time, { cast, thrust, brace }, lidOpen, gaze) {
      const calm = (1 - cast) * (1 - thrust);
      group.position.y = CASTER.y + Math.sin(time * 1.6) * 0.03 + cast * 0.42;
      group.rotation.x = cast * 0.1 - thrust * 0.2;
      group.scale.set(1 + brace * 0.12, 1 - brace * 0.16, 1 + brace * 0.12);
      arms.forEach(({ arm, side }, i) => {
        const type = calm * lidOpen * Math.sin(time * 13 + i * 2.4) * 0.07;
        arm.rotation.x = 1.02 * calm + 0.35 * cast + 1.62 * thrust + type;
        arm.rotation.z = side * (0.12 * calm + 2.25 * cast + 0.2 * thrust + Math.sin(time * 5 + i) * 0.05 * cast);
      });
      lid.rotation.x = 1.5 * (1 - lidOpen) - 0.22 * lidOpen;
      laptop.position.y = 0.92 + Math.sin(time * 1.9) * 0.025;
      head.rotation.set(gaze.y * (1 - cast * 0.7), gaze.x * (1 - cast * 0.7), 0);
      eyes.scale.y = Math.sin(time * 0.9) > 0.985 ? 0.1 : 1;
      const grown = overshoot((shared.uDay.value - 0.48) / 0.4);
      hair.visible = shared.uDay.value > 0.48;
      hair.scale.setScalar(Math.max(0.001, grown));
      hair.rotation.z = Math.sin(time * 1.7) * 0.02;
    },
  };
}

function createAtmosphere(shared: SharedUniforms) {
  const group = new Group();
  const uniforms = { uAge: { value: 1 }, uPower: { value: 1 } };
  group.add(
    createParticles(
      shared,
      260,
      `void particle(vec4 s, inout vec3 p, inout float size, inout vec4 color) {
        float t = uTime * (.05 + s.w * .08);
        p = vec3((s.x - .5) * 44. + sin(t * 7. + s.y * 30.) * 1.4, .4 + fract(s.y + t * .6) * 7., -24. + s.z * 34. + cos(t * 5. + s.x * 20.));
        size = .055;
        float blink = smoothstep(.35, 1., sin(uTime * (1. + s.w) + s.x * 60.));
        vec3 petal = mix(vec3(1.5, 1.35, 1.0), vec3(1.6, .95, 1.25), step(.6, s.w));
        color = vec4(mix(mix(vec3(.45, .35, 1.), uMood * 2. + .2, s.w) * 1.5, petal, uDay), mix(blink * .85, .8, uDay));
      }`,
      uniforms,
    ),
  );
  const mistMaterial = createMaterial(shared, {
    blend: "alpha",
    fragment: `
      varying vec3 vP;
      varying vec2 vUv;
      void main() {
        float n = fbm(vec2(vP.x * .10 + uTime * .05, vP.y * .32 - uTime * .02 + vP.z));
        float edge = smoothstep(0., .25, vUv.x) * smoothstep(1., .75, vUv.x) * smoothstep(1., .15, vUv.y);
        vec3 color = mix(vec3(.060, .045, .145), uMood * .6, .5) + uLightColor * .008;
        color = mix(color, mix(vec3(.92, .94, 1.08), uMood * 1.2, uStorm * .35) * (1. - uStorm * .22), uDay);
        gl_FragColor = vec4(color, smoothstep(.34, .85, n) * edge * mix(.8, .5, uDay));
      }
    `,
  });
  for (const [z, height] of [[-25, 7], [-34, 11], [-19.5, 3.2]] as const) {
    const mist = new Mesh(new PlaneGeometry(90, height), mistMaterial);
    mist.position.set(0, height * 0.42, z);
    group.add(mist);
  }
  return group;
}

export function createWorld(shared: SharedUniforms, grassCount: number) {
  const group = new Group();
  const caster = createCaster(shared);
  const stones = createStones(shared);
  castShadows(caster.group);
  castShadows(stones);
  group.add(
    createSky(shared),
    createTerrain(shared),
    createDais(shared),
    stones,
    createGrass(shared, grassCount),
    caster.group,
    createAtmosphere(shared),
  );
  return { group, caster };
}
