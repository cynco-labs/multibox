import { BoxGeometry, Mesh, type Vector3 } from "three";

import { createMaterial, type SharedUniforms, type Uniforms } from "./shared";

export const MACHINE_FACE = `
uniform float uTyped;
uniform float uAwake;
vec3 machineFace(vec2 q) {
  vec2 edge = abs(q);
  if (max(edge.x, edge.y) > 1.) return vec3(0.);
  float frame = max(step(.955, edge.x), step(.94, edge.y));
  float y = (.86 - q.y) / 1.72 * 6.;
  float row = floor(y);
  float inside = step(0., row) * step(row, 5.);
  float line = row + max(0., floor(uTyped) - 5.);
  float typed = clamp(uTyped - line, 0., 1.);
  float indent = floor(hash11(line * 3.7 + 1.) * 3.) * .09;
  float end = indent + (.28 + .5 * hash11(line + 5.)) * typed;
  float x = (q.x + .84) / 1.68;
  float ink = step(indent, x) * step(x, end) * step(.28, fract(y)) * step(fract(y), .74);
  float cursor = step(end + .015, x) * step(x, end + .06) * step(.18, fract(y)) * step(fract(y), .82) * step(abs(line - floor(uTyped)), .1);
  float blink = max(step(.5, fract(uTime * 1.4)), uAwake * step(.01, typed));
  float tint = hash11(line * 1.9 + 2.);
  vec3 code = mix(vec3(.10, .95, 1.25), vec3(.85, 1.25, 1.4), step(.6, tint));
  vec3 glass = vec3(.004, .035, .055) * (1. + uAwake * 2.2);
  return glass + inside * (ink * code * uAwake + cursor * blink * vec3(.7, 1.3, 1.5) * (.35 + uAwake * .65)) + frame * vec3(.05, .62, .82) * (.25 + uAwake * .9);
}
`;

export function createMachine(shared: SharedUniforms, size: Vector3, uniforms: Uniforms) {
  return new Mesh(
    new BoxGeometry(size.x, size.y, size.z),
    createMaterial(shared, {
      uniforms,
      vertex: `
        varying vec3 vP;
        varying vec3 vN;
        varying vec2 vUv;
        varying float vFront;
        void main() {
          vUv = uv;
          vFront = normal.z;
          vec4 world = modelMatrix * vec4(position, 1.);
          vP = world.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragment: `
        varying vec3 vP;
        varying vec3 vN;
        varying vec2 vUv;
        varying float vFront;
        ${MACHINE_FACE}
        void main() {
          vec3 n = normalize(vN);
          vec3 color = shade(vec3(.07, .16, .22), n, vP);
          vec2 e = min(vUv, 1. - vUv);
          color += step(min(e.x, e.y), .035) * vec3(.03, .34, .46) * (.3 + uAwake);
          if (vFront > .5) color = machineFace(vUv * 2. - 1.);
          gl_FragColor = vec4(fogged(color, vP), 1.);
        }
      `,
    }),
  );
}
