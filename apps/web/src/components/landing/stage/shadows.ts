import { DepthTexture, NearestFilter, OrthographicCamera, type Object3D, UnsignedIntType, Vector3, type WebGLRenderer, WebGLRenderTarget } from "three";

import { FOCUS, NO_SHADOW, SHADOW_LAYER, type SharedUniforms } from "./shared";

const SIZE = 1024;
const REACH = 25;
const DISTANCE = 48;
const CENTRE = new Vector3(FOCUS.x, 0, FOCUS.z + 4);

export class Shadows {
  private readonly camera = new OrthographicCamera(-REACH, REACH, REACH, -REACH, 1, 100);
  private readonly depth = new DepthTexture(SIZE, SIZE, UnsignedIntType);
  private readonly target = new WebGLRenderTarget(SIZE, SIZE, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: this.depth });

  constructor(private readonly shared: SharedUniforms) {
    this.camera.layers.set(SHADOW_LAYER);
  }

  render(renderer: WebGLRenderer, scene: Object3D) {
    const { camera, shared } = this;
    camera.position.copy(shared.uKeyDir.value).multiplyScalar(DISTANCE).add(CENTRE);
    camera.lookAt(CENTRE);
    camera.updateMatrixWorld();
    shared.uShadowMatrix.value
      .makeScale(0.5, 0.5, 0.5)
      .setPosition(0.5, 0.5, 0.5)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse);
    shared.tShadow.value = NO_SHADOW;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    shared.tShadow.value = this.depth;
  }

  dispose() {
    this.target.dispose();
    this.depth.dispose();
  }
}
