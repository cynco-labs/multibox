const ATTRIBUTES = ["position", "normal", "uv", "seed", "instanceMatrix"];
const FRAME_FLOATS = 88;

interface Program {
  readonly program: WebGLProgram;
  readonly names: readonly string[];
  readonly textures: readonly string[];
  readonly shaders: readonly WebGLShader[];
  places: (WebGLUniformLocation | null)[] | null;
}

interface Words {
  readonly texture: WebGLTexture;
  readonly canvas: HTMLCanvasElement;
  readonly drop: number;
  readonly font: string;
  readonly color: string;
  readonly text: string;
}

interface Shape {
  readonly array: WebGLVertexArrayObject;
  readonly buffers: Map<number, WebGLBuffer>;
}

export class Replay {
  private readonly programs: Program[] = [];
  private readonly shapes: Shape[] = [];
  private readonly targets = new Map<number, WebGLFramebuffer>();
  private readonly textures = new Map<number, WebGLTexture>();
  private readonly cubes = new Set<number>();
  private readonly depths: WebGLRenderbuffer[] = [];
  private readonly labels: Words[] = [];
  private readonly frame: WebGLBuffer;
  private readonly white: WebGLTexture;
  private readonly parallel: { readonly COMPLETION_STATUS_KHR: number } | null;
  private readonly decoder = new TextDecoder();
  private words = new Uint32Array(0);
  private reals = new Float32Array(0);
  private bytes = new Uint8Array(0);
  private at = 0;
  private worn: Program | null = null;
  private disposed = false;

  constructor(private readonly gl: WebGL2RenderingContext) {
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      throw new Error("This browser cannot draw into floating-point textures");
    }
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.frame = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frame);
    gl.bufferData(gl.UNIFORM_BUFFER, FRAME_FLOATS * 4, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.frame);
    this.white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.depthFunc(gl.LEQUAL);
  }

  run(words: Uint32Array<ArrayBuffer>) {
    this.words = words;
    this.reals = new Float32Array(words.buffer, words.byteOffset, words.length);
    this.bytes = new Uint8Array(words.buffer, words.byteOffset, words.byteLength);
    this.at = 0;
    while (this.at < words.length) this.step(this.word());
  }
  async compiled() {
    const { gl, parallel } = this;
    if (!parallel) return;
    const pending = this.programs.filter(({ places }) => !places);
    while (pending.some(({ program }) => !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))) {
      if (gl.isContextLost()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  dispose() {
    const { gl } = this;
    this.disposed = true;
    for (const depth of this.depths) gl.deleteRenderbuffer(depth);
    for (const { program } of this.programs) gl.deleteProgram(program);
    for (const { array, buffers } of this.shapes) {
      gl.deleteVertexArray(array);
      for (const buffer of buffers.values()) gl.deleteBuffer(buffer);
    }
    for (const target of this.targets.values()) gl.deleteFramebuffer(target);
    for (const texture of this.textures.values()) gl.deleteTexture(texture);
    gl.deleteTexture(this.white);
    gl.deleteBuffer(this.frame);
  }

  private word() {
    return this.words[this.at++] ?? 0;
  }

  private flag() {
    return this.word() === 1;
  }

  private floats(count: number) {
    this.at += count;
    return this.reals.subarray(this.at - count, this.at);
  }

  private text() {
    const length = this.word();
    const start = this.at * 4;
    this.at += Math.ceil(length / 4);
    return this.decoder.decode(this.bytes.subarray(start, start + length));
  }

  private step(op: number) {
    const { gl } = this;
    switch (op) {
      case 1:
        return this.program();
      case 2:
        return this.shape();
      case 3:
        return this.fill();
      case 4:
        return this.target();
      case 5:
        return this.pass();
      case 6:
        gl.bindBuffer(gl.UNIFORM_BUFFER, this.frame);
        return gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.floats(FRAME_FLOATS));
      case 7:
        return this.look();
      case 8:
        return this.uniform();
      case 9: {
        gl.activeTexture(gl.TEXTURE0 + this.word());
        const id = this.word();
        return gl.bindTexture(this.cubes.has(id) ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, this.textures.get(id) ?? this.white);
      }
      case 10:
        return this.draw();
      case 11:
        return this.cube();
      case 12:
        return this.face();
      case 13: {
        gl.activeTexture(gl.TEXTURE15);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.textures.get(this.word()) ?? null);
        return gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
      }
      case 14: {
        this.texture(this.word(), gl.LINEAR);
        const [width, height] = [this.word(), this.word()];
        const halves = new Uint16Array(this.words.buffer, this.words.byteOffset + this.at * 4, width * height * 2);
        this.at += width * height;
        return gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, width, height, 0, gl.RG, gl.HALF_FLOAT, halves);
      }
      case 15:
        return this.label();
      default:
        throw new Error(`Unknown drawing command ${op} at word ${this.at - 1}`);
    }
  }

  private program() {
    const { gl } = this;
    const id = this.word();
    const shaders = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].map((kind) => {
      const shader = gl.createShader(kind);
      if (!shader) throw new Error("The graphics context is gone");
      gl.shaderSource(shader, this.text());
      gl.compileShader(shader);
      return shader;
    });
    const program = gl.createProgram();
    for (const shader of shaders) gl.attachShader(program, shader);
    ATTRIBUTES.forEach((name, slot) => gl.bindAttribLocation(program, slot, name));
    gl.linkProgram(program);
    const names = Array.from({ length: this.word() }, () => this.text());
    const textures = Array.from({ length: this.word() }, () => this.text());
    this.programs[id] = { program, names, textures, shaders, places: null };
  }

  private wear(entry: Program) {
    const { gl } = this;
    if (this.worn !== entry) gl.useProgram(entry.program);
    this.worn = entry;
    if (entry.places) return;
    const { program, shaders } = entry;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = [gl.getProgramInfoLog(program), ...shaders.map((shader) => gl.getShaderInfoLog(shader))];
      throw new Error(`A landing shader failed to build: ${logs.filter(Boolean).join("\n")}`);
    }
    entry.places = ["modelMatrix", ...entry.names].map((name) => gl.getUniformLocation(program, name));
    const frame = gl.getUniformBlockIndex(program, "Frame");
    if (frame !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, frame, 0);
    ["tShadow", ...entry.textures].forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(program, name), unit));
    for (const shader of shaders) gl.deleteShader(shader);
  }

  private shape() {
    const { gl } = this;
    const id = this.word();
    const array = gl.createVertexArray();
    const buffers = new Map<number, WebGLBuffer>();
    gl.bindVertexArray(array);
    for (let left = this.word(); left > 0; left--) {
      const slot = this.word();
      const size = this.word();
      const each = this.flag();
      const live = this.flag();
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.floats(this.word()), live ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      for (let column = 0; column * 4 < size; column++) {
        gl.enableVertexAttribArray(slot + column);
        gl.vertexAttribPointer(slot + column, Math.min(4, size), gl.FLOAT, false, size * 4, column * 16);
        gl.vertexAttribDivisor(slot + column, each ? 1 : 0);
      }
      buffers.set(slot, buffer);
    }
    const indices = this.word();
    if (indices > 0) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.words.subarray(this.at, this.at + indices), gl.STATIC_DRAW);
      this.at += indices;
    }
    gl.bindVertexArray(null);
    this.shapes[id] = { array, buffers };
  }

  private fill() {
    const { gl } = this;
    const buffer = this.shapes[this.word()]?.buffers.get(this.word());
    const data = this.floats(this.word());
    if (!buffer) throw new Error("A drawing command fills a buffer that was never made");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  }

  private target() {
    const { gl } = this;
    const [id, depth, store, width, height] = [this.word(), this.word(), this.word(), this.word(), this.word()];
    const framebuffer = this.targets.get(id) ?? gl.createFramebuffer();
    this.targets.set(id, framebuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    if (store !== 3) {
      const smooth = store === 1;
      const texture = this.texture(id, smooth ? gl.LINEAR : gl.NEAREST);
      if (store === 2) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    if (depth > 0) {
      const texture = this.texture(depth, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    }
  }

  private texture(id: number, filter: number) {
    const { gl } = this;
    const texture = this.textures.get(id) ?? gl.createTexture();
    this.textures.set(id, texture);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private pass() {
    const { gl } = this;
    const [target, width, height, clear] = [this.word(), this.word(), this.word(), this.word()];
    if (target === 0 && (gl.canvas.width !== width || gl.canvas.height !== height)) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets.get(target) ?? null);
    gl.viewport(0, 0, width, height);
    if (clear === 0) return;
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(clear === 1 ? gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  private look() {
    const { gl } = this;
    const entry = this.programs[this.word()];
    if (!entry) throw new Error("A drawing command wears a program that was never made");
    this.wear(entry);
    const blend = this.word();
    if (blend === 0) {
      gl.disable(gl.BLEND);
    } else {
      gl.enable(gl.BLEND);
      if (blend === 1) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      else if (blend === 2) gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      else if (blend === 3) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);
      else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    if (this.flag()) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
    gl.depthMask(this.flag());
    const side = this.word();
    const mirrored = this.flag();
    if (side === 0) {
      gl.disable(gl.CULL_FACE);
    } else {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
    }
    gl.frontFace(mirrored === (side === 2) ? gl.CCW : gl.CW);
  }

  private uniform() {
    const { gl } = this;
    const place = this.worn?.places?.[this.word()] ?? null;
    const data = this.floats(this.word());
    if (data.length === 1) gl.uniform1fv(place, data);
    else if (data.length === 2) gl.uniform2fv(place, data);
    else if (data.length === 3) gl.uniform3fv(place, data);
    else if (data.length === 4) gl.uniform4fv(place, data);
    else gl.uniformMatrix4fv(place, false, data);
  }

  private draw() {
    const { gl } = this;
    const shape = this.shapes[this.word()];
    if (!shape) throw new Error("A drawing command draws a shape that was never made");
    gl.bindVertexArray(shape.array);
    const mode = this.flag() ? gl.POINTS : gl.TRIANGLES;
    const count = this.word();
    const indexed = this.flag();
    const instances = this.word();
    if (indexed && instances > 0) gl.drawElementsInstanced(mode, count, gl.UNSIGNED_INT, 0, instances);
    else if (indexed) gl.drawElements(mode, count, gl.UNSIGNED_INT, 0);
    else if (instances > 0) gl.drawArraysInstanced(mode, 0, count, instances);
    else gl.drawArrays(mode, 0, count);
    gl.bindVertexArray(null);
  }
  private cube() {
    const { gl } = this;
    const [id, size, levels] = [this.word(), this.word(), this.word()];
    const texture = gl.createTexture();
    this.textures.set(id, texture);
    this.cubes.add(id);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels || Math.log2(size) + 1, gl.RGBA16F, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer();
    this.targets.set(id, framebuffer);
    if (!this.flag()) return;
    const depth = gl.createRenderbuffer();
    this.depths.push(depth);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  }

  private face() {
    const { gl } = this;
    const [id, face, level, size] = [this.word(), this.word(), this.word(), this.word()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets.get(id) ?? null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, this.textures.get(id) ?? null, level);
    gl.viewport(0, 0, size, size);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  private label() {
    const { gl } = this;
    const texture = this.texture(this.word(), gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharper.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    const canvas = document.createElement("canvas");
    canvas.width = this.word();
    canvas.height = this.word();
    const label: Words = { texture, canvas, drop: this.word(), font: this.text(), color: this.text(), text: this.text() };
    this.write(label);
    if (this.labels.push(label) > 1) return;
    document.fonts.load(label.font).then(
      () => {
        if (!this.disposed) for (const each of this.labels) this.write(each);
      },
      () => {},
    );
  }

  private write({ texture, canvas, drop, font, color, text }: Words) {
    const { gl } = this;
    const pen = canvas.getContext("2d");
    if (!pen) return;
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.font = font;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillStyle = color;
    pen.fillText(text, canvas.width / 2, canvas.height / 2 + drop);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
}
