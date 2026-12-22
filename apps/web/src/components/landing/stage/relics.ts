import {
  AdditiveBlending,
  AmbientLight,
  Box3,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";

import { BLAST } from "../beats";
import type { Choice, Loadout } from "../loadout";
import type { Reagent } from "../spells";
import { AMBER, clamp01, CYAN, VIOLET } from "./shared";

export interface RelicSource {
  readonly name: string;
  readonly svg: string;
  readonly tile: string;
  readonly ink: string;
}

export type RelicSources = Record<Reagent, readonly RelicSource[]>;

export const RELIC_ACCENTS: Record<Reagent, Color> = { model: VIOLET, sandbox: CYAN, tools: AMBER };

const FOV = 28;
const DISTANCE = 12;
const VIEW_HEIGHT = 2 * DISTANCE * Math.tan((FOV * Math.PI) / 360);
const LABEL_FONT = '600 104px "Space Grotesk Variable", system-ui, sans-serif';

interface Module {
  readonly root: Group;
  readonly animate: (time: number, focus: number) => void;
}

class Spring {
  speed = 0;

  constructor(public value: number) {}

  snap(value: number) {
    this.value = value;
    this.speed = 0;
  }

  chase(goal: number, delta: number, rate: number) {
    this.value += (goal - this.value) * (1 - Math.exp(-rate * delta));
    this.speed = 0;
  }

  step(goal: number, delta: number, stiffness: number) {
    this.speed += ((goal - this.value) * stiffness - this.speed * 1.45 * Math.sqrt(stiffness)) * delta;
    this.value += this.speed * delta;
  }
}

interface Place {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly yaw: number;
  readonly held: number;
}

interface Piece extends Module, Choice {
  readonly springs: Record<keyof Place, Spring>;
}

interface Rack {
  readonly halo: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly pieces: readonly Piece[];
}

const PLACE_KEYS = ["x", "y", "z", "scale", "yaw", "held"] as const satisfies readonly (keyof Place)[];
const FRONT: Place = { x: 0, y: 0, z: 0, scale: 0.69, yaw: -0.3, held: 0 };
const SIDE_X = 1.74;
const CAST_SECONDS = 1.5;

function besideFront(side: -1 | 1): Place {
  return { x: side * SIDE_X, y: 0.16, z: -1.4, scale: 0.4, yaw: side * -0.42, held: 0 };
}

function besideWizard(slot: number): Place {
  const side = slot === 0 ? -1 : 1;
  return { x: side * 1.32, y: -0.72, z: 0, scale: 0.25, yaw: side * -0.3, held: 1 };
}

function aboveWizard(slot: number, cast: number): Place {
  const turn = cast * cast * (3 - 2 * cast) * Math.PI * 2;
  const lift = Math.sin(cast * Math.PI);
  const angle = (slot - 1) * ((Math.PI * 2) / 3) + turn;
  const x = Math.sin(angle);
  const depth = Math.cos(angle);
  return {
    x: x * (1.5 - lift * 0.25),
    y: 0.42 + depth * 0.06 + lift * 0.5,
    z: depth * 0.6,
    scale: 0.31 + depth * 0.03 + lift * 0.09,
    yaw: -x * 0.34,
    held: 1,
  };
}

function spiralling(slot: number, pull: number): Place {
  const windUp = Math.sin(Math.min(1, pull * 2.2) * Math.PI) * 0.22;
  const fall = pull ** 3;
  const angle = (slot - 1) * ((Math.PI * 2) / 3) + pull ** 2.2 * Math.PI * 4.6;
  const reach = (1.5 + windUp) * (1 - fall);
  const depth = Math.cos(angle);
  return {
    x: Math.sin(angle) * reach,
    y: (0.42 + depth * 0.34 * Math.min(1, pull * 2)) * (1 - fall),
    z: depth * 0.6 * (1 - fall),
    scale: (0.34 + windUp * 0.4) * (1 - pull ** 4) + 0.02,
    yaw: -Math.sin(angle) * 0.34 + fall * 9,
    held: 1,
  };
}

function createEnvironment(renderer: WebGLRenderer) {
  const room = new Scene();
  const panel = (color: string, strength: number, width: number, height: number, x: number, y: number, z: number) => {
    const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength), side: DoubleSide });
    const mesh = new Mesh(new PlaneGeometry(width, height), material);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
  };
  const shell = new Mesh(new SphereGeometry(30, 24, 16), new MeshBasicMaterial({ color: "#0d0a1d", side: DoubleSide }));
  room.add(shell);
  panel("#cfd2ff", 9, 9, 5, 2, 11, 4);
  panel("#ffffff", 14, 1.1, 12, -9, 3, 6);
  panel("#8f7bff", 5, 6, 12, 12, 1, 2);
  panel("#ffd9b0", 6, 1.4, 9, 8, -1, 9);
  panel("#4b3aa6", 3, 18, 5, 0, -9, 4);
  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(room, 0.02);
  generator.dispose();
  room.traverse((object) => {
    if (object instanceof Mesh) {
      object.geometry.dispose();
      object.material.dispose();
    }
  });
  return target;
}

function drawLabel(canvas: HTMLCanvasElement, text: string) {
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = LABEL_FONT;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#f2f0f7";
  context.fillText(text, canvas.width / 2, canvas.height / 2 + 6);
}

class Workshop {
  private readonly labels: { canvas: HTMLCanvasElement; texture: Texture; text: string }[] = [];
  private readonly loader = new SVGLoader();
  readonly dark = new MeshStandardMaterial({ color: "#3d4054", metalness: 0.88, roughness: 0.38 });
  readonly steel = new MeshStandardMaterial({ color: "#d5d7e4", metalness: 1, roughness: 0.2 });
  readonly gold = new MeshStandardMaterial({ color: "#f5b544", metalness: 1, roughness: 0.24 });
  readonly black = new MeshStandardMaterial({ color: "#06060a", metalness: 0.3, roughness: 0.6 });

  glow(color: Color, strength = 1) {
    return new MeshBasicMaterial({ color: color.clone().multiplyScalar(strength), toneMapped: false });
  }

  tile(color: string) {
    return new MeshPhysicalMaterial({ color, metalness: 0.15, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.45 });
  }

  box(parent: Group, size: readonly [number, number, number], at: readonly [number, number, number], material: Material, radius = 0) {
    const geometry: BufferGeometry = radius > 0 ? new RoundedBoxGeometry(...size, 4, radius) : new BoxGeometry(...size);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...at);
    parent.add(mesh);
    return mesh;
  }

  repeat(parent: Group, geometry: BufferGeometry, material: Material, places: readonly { at: Vector3; turn?: Quaternion }[]) {
    const mesh = new InstancedMesh(geometry, material, places.length);
    const one = new Vector3(1, 1, 1);
    const still = new Quaternion();
    places.forEach(({ at, turn }, i) => mesh.setMatrixAt(i, new Matrix4().compose(at, turn ?? still, one)));
    parent.add(mesh);
  }

  label(parent: Group, text: string, width: number, at: readonly [number, number, number]) {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 176;
    drawLabel(canvas, text);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    this.labels.push({ canvas, texture, text });
    const material = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
    const mesh = new Mesh(new PlaneGeometry(width, (width * canvas.height) / canvas.width), material);
    mesh.position.set(...at);
    parent.add(mesh);
  }

  redrawLabels() {
    for (const { canvas, texture, text } of this.labels) {
      drawLabel(canvas, text);
      texture.needsUpdate = true;
    }
  }

  mark(source: RelicSource, size: number, glow: number) {
    const { paths } = this.loader.parse(source.svg.replaceAll("currentColor", source.ink));
    const viewBox = /viewBox="([^"]+)"/.exec(source.svg)?.[1]?.split(/[\s,]+/).map(Number) ?? [];
    const [, , width = 24, height = 24] = viewBox;
    const fine = Math.min(width, height);
    const drawing = new Group();
    for (const [order, path] of paths.entries()) {
      const style = path.userData?.style as { fill?: string; stroke?: string; strokeWidth?: number } | undefined;
      const painted = style?.fill && style.fill !== "none" ? style.fill : (style?.stroke ?? source.ink);
      const color = new Color(painted);
      const material = new MeshStandardMaterial({ color, metalness: 0.12, roughness: 0.28, emissive: color, emissiveIntensity: glow });
      if (style?.fill === "none") {
        const radius = (style.strokeWidth ?? 1) / 2;
        for (const line of path.subPaths) {
          const points = line.getPoints(18).map((point: Vector2) => new Vector3(point.x, point.y, 0));
          const first = points[0];
          const last = points[points.length - 1];
          if (!first || !last) continue;
          const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3(points, false, "centripetal"), 160, radius, 14), material);
          drawing.add(tube);
          for (const end of [first, last]) {
            const cap = new Mesh(new SphereGeometry(radius, 16, 12), material);
            cap.position.copy(end);
            drawing.add(cap);
          }
        }
        continue;
      }
      const geometry = new ExtrudeGeometry(path.toShapes(), {
        depth: fine * 0.09,
        curveSegments: 10,
        bevelThickness: fine * 0.014,
        bevelSize: fine * 0.006,
        bevelSegments: 3,
      });
      const mesh = new Mesh(geometry, material);
      mesh.position.z = order * fine * 0.012;
      drawing.add(mesh);
    }
    const bounds = new Box3().setFromObject(drawing);
    const extent = bounds.getSize(new Vector3());
    const centre = bounds.getCenter(new Vector3());
    const scale = (size * (width > height * 2 ? 1.22 : 1)) / Math.max(extent.x, extent.y);
    drawing.position.set(-centre.x * scale, centre.y * scale, -bounds.min.z * scale);
    drawing.scale.set(scale, -scale, scale);
    const holder = new Group();
    holder.add(drawing);
    return holder;
  }

  bothSides(parent: Group, source: RelicSource, size: number, depth: number, glow: number) {
    const front = this.mark(source, size, glow);
    front.position.z = depth;
    const back = front.clone();
    back.position.z = -depth;
    back.rotation.y = Math.PI;
    parent.add(front, back);
  }
}

function createGlass(accent: Color) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uAccent: { value: accent } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vView;
      varying vec3 vNormalWorld;
      void main() {
        vUv = uv;
        vec4 view = modelViewMatrix * vec4(position, 1.);
        vView = -view.xyz;
        vNormalView = normalize(normalMatrix * normal);
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vView;
      varying vec3 vNormalWorld;
      uniform vec3 uAccent;
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vView)));
        float fresnel = pow(1. - facing, 2.2);
        vec2 border = min(vUv, 1. - vUv);
        float edge = 1. - smoothstep(0., .1, min(border.x, border.y));
        float sweep = vUv.x + vUv.y * .55 + vNormalWorld.x * 1.6;
        float streak = smoothstep(.62, .64, sweep) * smoothstep(.86, .84, sweep) + .6 * smoothstep(.91, .92, sweep) * smoothstep(.97, .96, sweep);
        float front = step(0., vNormalView.z);
        vec3 color = uAccent * (.008 + fresnel * .26 + edge * .13) + vec3(.80, .88, 1.) * streak * .07 * front;
        color += uAccent * (1. - vUv.y) * (1. - vUv.y) * .035;
        gl_FragColor = vec4(color, 1.);
      }
    `,
  });
}

function createSandboxModule(shop: Workshop, source: RelicSource, accent: Color): Module {
  const root = new Group();
  const light = shop.glow(accent, 1.25);
  shop.box(root, [2.36, 0.52, 2.36], [0, -1.12, 0], shop.dark, 0.09);
  shop.box(root, [2.2, 0.05, 2.2], [0, -0.835, 0], light);
  shop.box(root, [2.36, 0.2, 2.36], [0, 1.16, 0], shop.dark, 0.07);
  shop.box(root, [2.2, 0.035, 2.2], [0, 1.045, 0], light);
  shop.box(root, [2.2, 0.05, 2.2], [0, -0.79, 0], shop.black);
  const corners = [-1, 1].flatMap((x) => [-1, 1].map((z) => ({ x, z })));
  for (const { x, z } of corners) shop.box(root, [0.15, 1.9, 0.15], [x * 1.05, 0.12, z * 1.05], shop.steel, 0.035);
  shop.repeat(root, new CylinderGeometry(0.075, 0.075, 0.06, 6), shop.steel, corners.map(({ x, z }) => ({ at: new Vector3(x * 1.02, 1.27, z * 1.02) })));
  shop.repeat(root, new CylinderGeometry(0.16, 0.2, 0.14, 20), shop.black, corners.map(({ x, z }) => ({ at: new Vector3(x * 0.88, -1.42, z * 0.88) })));
  shop.repeat(root, new BoxGeometry(0.05, 0.13, 1.5), shop.steel, Array.from({ length: 13 }, (_, i) => ({ at: new Vector3((i - 6) * 0.125, 1.3, 0) })));
  shop.repeat(
    root,
    new BoxGeometry(0.03, 0.24, 0.07),
    shop.black,
    [-1, 1].flatMap((side) => Array.from({ length: 11 }, (_, i) => ({ at: new Vector3(side * 1.18, -1.12, (i - 5) * 0.16) }))),
  );
  shop.box(root, [1.86, 0.34, 0.03], [0, -1.12, 1.18], shop.black, 0.012);
  shop.label(root, source.name, 1.72, [0, -1.12, 1.205]);
  for (const [i, x] of [-1.03, 1.03].entries()) shop.box(root, [0.055, 0.055, 0.03], [x, -1.12, 1.185], i ? light : shop.glow(new Color("#7dffb0")));

  const core = new Group();
  shop.box(core, [1.36, 1.36, 0.22], [0, 0, 0], shop.tile(source.tile), 0.1);
  shop.bothSides(core, source, 0.94, 0.11, 0.12);
  core.position.y = 0.13;
  root.add(core);

  const glass = new Mesh(new BoxGeometry(2.02, 1.8, 2.02), createGlass(accent));
  glass.position.y = 0.12;
  glass.renderOrder = 2;
  root.add(glass);

  return {
    root,
    animate(time, focus) {
      core.rotation.y = Math.sin(time * 0.8) * 0.28 * focus;
      core.position.y = 0.13 + Math.sin(time * 1.7) * 0.045;
    },
  };
}

function createModelModule(shop: Workshop, source: RelicSource, accent: Color): Module {
  const root = new Group();
  const light = shop.glow(accent, 1.25);
  const disc = new Group();
  const round = (radius: number, depth: number, material: Material) => {
    const mesh = new Mesh(new CylinderGeometry(radius, radius, depth, 96).rotateX(Math.PI / 2), material);
    disc.add(mesh);
  };
  const ring = (radius: number, tube: number, material: Material, z = 0) => {
    for (const side of z ? [-1, 1] : [1]) {
      const mesh = new Mesh(new TorusGeometry(radius, tube, 18, 128), material);
      mesh.position.z = z * side;
      disc.add(mesh);
    }
  };
  round(1.2, 0.34, shop.dark);
  round(0.94, 0.4, shop.tile(source.tile));
  ring(1.13, 0.085, shop.steel, 0.17);
  ring(0.97, 0.022, light, 0.2);
  shop.repeat(
    disc,
    new BoxGeometry(0.1, 0.09, 0.3),
    shop.steel,
    Array.from({ length: 48 }, (_, i) => {
      const angle = (i / 48) * Math.PI * 2;
      return { at: new Vector3(Math.cos(angle) * 1.235, Math.sin(angle) * 1.235, 0), turn: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle) };
    }),
  );
  const bolt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
  shop.repeat(
    disc,
    new CylinderGeometry(0.045, 0.045, 0.56, 6),
    shop.black,
    Array.from({ length: 6 }, (_, i) => {
      const angle = ((i + 0.5) / 6) * Math.PI * 2;
      return { at: new Vector3(Math.cos(angle) * 1.13, Math.sin(angle) * 1.13, 0), turn: bolt };
    }),
  );
  shop.bothSides(disc, source, 1.12, 0.2, 0.26);
  disc.position.y = 0.12;

  const gimbal = new Group();
  gimbal.add(new Mesh(new TorusGeometry(1.5, 0.03, 12, 128), shop.steel));
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const node = shop.box(gimbal, [0.15, 0.15, 0.15], [Math.cos(angle) * 1.5, Math.sin(angle) * 1.5, 0], light, 0.03);
    node.rotation.z = angle;
  }
  gimbal.position.y = 0.12;

  const plate = new Group();
  shop.box(plate, [1.96, 0.42, 0.24], [0, 0, 0], shop.dark, 0.08);
  shop.box(plate, [1.8, 0.022, 0.25], [0, -0.17, 0], light);
  shop.label(plate, source.name, 1.76, [0, 0.015, 0.125]);
  plate.position.set(0, -1.6, 0.3);
  root.add(disc, gimbal, plate);

  return {
    root,
    animate(time, focus) {
      disc.rotation.y = Math.sin(time * 0.7) * 0.34 * focus;
      gimbal.rotation.set(-1.12 + Math.sin(time * 0.6) * 0.1, 0.2, time * 0.7);
    },
  };
}

function createToolModule(shop: Workshop, source: RelicSource, accent: Color): Module {
  const root = new Group();
  const light = shop.glow(accent, 1.2);
  const card = new Group();
  shop.box(card, [2.16, 2.16, 0.44], [0, 0, 0], shop.dark, 0.14);
  for (const side of [-1, 1]) {
    for (const [width, height, x, y] of [[2.02, 0.1, 0, 0.96], [2.02, 0.1, 0, -0.96], [0.1, 1.82, 0.96, 0], [0.1, 1.82, -0.96, 0]] as const) {
      shop.box(card, [width, height, 0.08], [x, y, side * 0.23], shop.steel, 0.03);
    }
    shop.box(card, [1.8, 1.8, 0.03], [0, 0, side * 0.225], shop.tile(source.tile), 0.012);
    shop.box(card, [1.62, 0.02, 0.01], [0, -0.76, side * 0.245], light);
  }
  shop.repeat(card, new BoxGeometry(0.11, 0.3, 0.36), shop.gold, Array.from({ length: 10 }, (_, i) => ({ at: new Vector3((i - 4.5) * 0.18, 1.17, 0) })));
  shop.repeat(card, new BoxGeometry(0.08, 0.5, 0.2), shop.black, [-1, 1].flatMap((x) => [-0.4, 0.4].map((y) => ({ at: new Vector3(x * 1.07, y, 0) }))));
  const bolt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
  shop.repeat(card, new CylinderGeometry(0.035, 0.035, 0.56, 6), shop.black, [-1, 1].flatMap((x) => [-1, 1].map((y) => ({ at: new Vector3(x * 0.96, y * 0.96, 0), turn: bolt }))));
  shop.bothSides(card, source, 1.08, 0.24, 0.3);
  card.position.y = 0.16;

  const plate = new Group();
  shop.box(plate, [1.96, 0.42, 0.24], [0, 0, 0], shop.dark, 0.08);
  shop.box(plate, [1.8, 0.022, 0.25], [0, -0.17, 0], light);
  shop.label(plate, source.name, 1.76, [0, 0.015, 0.125]);
  plate.position.set(0, -1.32, 0.3);
  root.add(card, plate);

  return {
    root,
    animate(time, focus) {
      card.rotation.y = Math.sin(time * 0.75) * 0.36 * focus;
      card.rotation.x = Math.sin(time * 0.9) * 0.07 * focus;
      card.position.y = 0.16 + Math.sin(time * 1.6) * 0.04;
    },
  };
}

const MODULES: Record<Reagent, (shop: Workshop, source: RelicSource, accent: Color) => Module> = {
  sandbox: createSandboxModule,
  model: createModelModule,
  tools: createToolModule,
};

function createHalo(accent: Color) {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uAccent: { value: accent }, uPower: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 uAccent;
      uniform float uPower;
      void main() {
        float d = length((vUv - .5) * 2.);
        float glow = pow(max(1. - d, 0.), 2.6);
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
        gl_FragColor = vec4(uAccent * max(glow * .46 * uPower + grain * .012 * step(.001, glow), 0.), 1.);
      }
    `,
  });
  const halo = new Mesh(new PlaneGeometry(9, 7), material);
  halo.position.z = -2.4;
  halo.renderOrder = -1;
  return halo;
}

export class Relics {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 1, 40);
  private readonly shop = new Workshop();
  private readonly racks = new Map<Reagent, Rack>();
  private readonly environment: ReturnType<typeof createEnvironment>;
  private readonly key = new DirectionalLight("#fff8f0", 2.4);
  private readonly ambient = new AmbientLight("#8d8a9c", 0.35);
  private day = 0;
  private readonly wizard = new Vector2();
  private wizardScale = 1;
  private size = 1;
  private loadout: Loadout = [];
  private open: Reagent | null = null;
  private held = false;
  private castAge = CAST_SECONDS;
  private mergeAge: number = BLAST.relicsReturn;
  private power = 0;
  private narrow = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly sources: RelicSources,
  ) {
    this.environment = createEnvironment(renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 1.3;
    const key = this.key;
    key.position.set(3, 6, 7);
    const rim = new DirectionalLight("#8f7bff", 2.6);
    rim.position.set(-6, 2, -5);
    this.scene.add(key, rim, this.ambient);
    this.camera.position.z = DISTANCE;
    document.fonts.load(LABEL_FONT).then(
      () => this.shop.redrawLabels(),
      () => {},
    );
  }

  get visible() {
    return [...this.racks.values()].some(({ halo, pieces }) => halo.visible || pieces.some(({ root }) => root.visible));
  }

  browsing(): { reagent: Reagent; power: number } | null {
    return this.open && { reagent: this.open, power: this.power };
  }

  light(day: number) {
    this.day = day;
    this.scene.environmentIntensity = 1.3 + day * 0.7;
    this.key.intensity = 2.4 + day * 1.4;
    this.ambient.intensity = 0.35 + day * 1.4;
  }

  equip(loadout: Loadout) {
    this.loadout = loadout;
    for (const { reagent } of loadout) this.prepare(reagent);
  }

  browse() {
    const reagent = this.loadout.at(-1)?.reagent ?? null;
    if (reagent !== this.open) this.power = 0;
    this.open = reagent;
    this.castAge = CAST_SECONDS;
    this.rest();
    return reagent;
  }

  close() {
    this.open = null;
  }

  cast() {
    this.close();
    this.rest();
    this.castAge = 0;
  }

  merge() {
    this.close();
    this.castAge = CAST_SECONDS;
    this.mergeAge = 0;
  }

  rest() {
    this.mergeAge = BLAST.relicsReturn;
  }

  async warm() {
    for (const reagent of ["sandbox", "model", "tools"] as const) {
      const { pieces } = this.prepare(reagent);
      const hidden = pieces.filter(({ root }) => !root.visible);
      for (const { root } of hidden) root.visible = true;
      const compiled = this.renderer.compileAsync(this.scene, this.camera);
      for (const { root } of hidden) root.visible = false;
      await compiled;
    }
  }

  frame(aspect: number, reach: { x: number; y: number }, wizard: { x: number; y: number; scale: number } | null) {
    this.held = wizard !== null;
    if (wizard) {
      this.wizard.set((wizard.x - reach.x) * aspect, wizard.y - reach.y).multiplyScalar(VIEW_HEIGHT / 2);
      this.wizardScale = wizard.scale;
    }
    this.narrow = aspect < 0.8;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.camera.projectionMatrix.elements[8] = -reach.x;
    this.camera.projectionMatrix.elements[9] = -reach.y;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.size = Math.min(1, Math.max(0.5, aspect / 1.66)) * (VIEW_HEIGHT / 6);
  }

  update(time: number, delta: number, pointer: Vector2, still: boolean) {
    this.castAge = still ? CAST_SECONDS : Math.min(CAST_SECONDS, this.castAge + delta);
    this.mergeAge = still ? BLAST.relicsReturn : Math.min(BLAST.relicsReturn, this.mergeAge + delta);
    this.power = still ? 1 : Math.min(1, this.power + delta / 0.95);
    const places = this.arrange();
    for (const [reagent, { halo, pieces }] of this.racks) {
      const glow = halo.material.uniforms.uPower!;
      const goal = reagent === this.open ? 1 - this.day * 0.75 : 0;
      glow.value = still ? goal : glow.value + (goal - glow.value) * (1 - Math.exp(-(goal ? 4 : 9) * delta));
      halo.visible = glow.value > 0.01;
      halo.scale.setScalar(this.size);
      for (const piece of pieces) this.pose(piece, places.get(piece), time, delta, pointer, still);
    }
  }

  render() {
    if (!this.visible) return;
    this.renderer.setRenderTarget(null);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      for (const material of [object.material].flat()) {
        if (material instanceof MeshBasicMaterial) material.map?.dispose();
        material.dispose();
      }
    });
    this.environment.dispose();
  }

  private prepare(reagent: Reagent): Rack {
    const known = this.racks.get(reagent);
    if (known) return known;
    const accent = RELIC_ACCENTS[reagent];
    const halo = createHalo(accent);
    halo.visible = false;
    const pieces = this.sources[reagent].map((source, index): Piece => {
      const module = MODULES[reagent](this.shop, source, accent);
      module.root.visible = false;
      return {
        ...module,
        reagent,
        index,
        springs: { x: new Spring(0), y: new Spring(0), z: new Spring(0), scale: new Spring(0), yaw: new Spring(0), held: new Spring(1) },
      };
    });
    this.scene.add(halo, ...pieces.map(({ root }) => root));
    const rack: Rack = { halo, pieces };
    this.racks.set(reagent, rack);
    return rack;
  }

  private arrange() {
    const places = new Map<Piece, Place>();
    const chosen = this.loadout.map(({ reagent, index }) => this.prepare(reagent).pieces[index]!);
    if (this.mergeAge < BLAST.relicsReturn) {
      const pull = this.mergeAge / BLAST.gathered;
      if (this.held && pull < 1) chosen.forEach((piece, slot) => places.set(piece, spiralling(slot, pull)));
      return places;
    }
    if (this.held) {
      const cast = this.castAge / CAST_SECONDS;
      const middle = (3 - chosen.length) / 2;
      chosen.forEach((piece, slot) => places.set(piece, this.open ? this.waiting(slot) : aboveWizard(slot + middle, cast)));
    }
    const front = chosen.at(-1);
    if (!this.open || !front) return places;
    places.set(front, FRONT);
    const { pieces } = this.prepare(this.open);
    const spare = pieces.filter((piece) => piece !== front && !chosen.includes(piece));
    const after = spare.findIndex(({ index }) => index > front.index);
    const right = spare[after < 0 ? 0 : after];
    const left = spare.at((after < 0 ? 0 : after) - 1);
    const room = this.narrow && this.held ? 3 - chosen.length : 2;
    if (right && room > 0) places.set(right, besideFront(1));
    if (left && left !== right && room > 1) places.set(left, besideFront(-1));
    return places;
  }

  private waiting(slot: number): Place {
    return this.narrow ? besideFront(slot === 0 ? -1 : 1) : besideWizard(slot);
  }

  private pose({ root, animate, springs, index }: Piece, place: Place | undefined, time: number, delta: number, pointer: Vector2, still: boolean) {
    if (!place && !root.visible) return;
    const merging = this.mergeAge < BLAST.relicsReturn;
    if (merging && !place) {
      springs.scale.snap(0);
      root.visible = false;
      return;
    }
    if (place && !root.visible) {
      const joining = place.held === 0 && place.scale < FRONT.scale && this.power > 0.5;
      springs.scale.snap(0);
      springs.x.snap(joining ? place.x * 1.5 : 0);
      springs.y.snap(joining ? place.y : 0);
      springs.z.snap(place.z);
      springs.yaw.snap(joining ? place.yaw : place.yaw - 3.4);
      springs.held.snap(joining ? 0 : 1);
    }
    if (place) {
      for (const key of PLACE_KEYS) {
        if (still) springs[key].snap(place[key]);
        else if (merging) springs[key].chase(place[key], delta, 12 + (this.mergeAge / BLAST.gathered) * 60);
        else springs[key].step(place[key], delta, 58);
      }
    } else if (still) {
      springs.scale.snap(0);
    } else {
      springs.scale.step(-0.05, delta, 130);
    }
    const { size } = this;
    const held = springs.held.value;
    const grow = 1 + (this.wizardScale - 1) * held;
    const scale = Math.max(0, springs.scale.value) * size * grow;
    root.visible = scale > 0.004;
    if (!root.visible) return;
    const bob = still ? 0 : Math.sin(time * 1.3 + index * 1.7) * 0.05;
    root.position.set(
      springs.x.value * size * grow + this.wizard.x * held,
      (springs.y.value * grow + bob) * size + this.wizard.y * held,
      springs.z.value * size,
    );
    root.rotation.set(0.2 - pointer.y * 0.08, springs.yaw.value + pointer.x * 0.22, 0);
    root.scale.setScalar(scale);
    animate(still ? 0 : time, 0.4 + 0.6 * clamp01((springs.scale.value - 0.4) / 0.29));
  }
}
