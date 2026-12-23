const WAVES: readonly OscillatorType[] = ["sine", "triangle", "square", "sawtooth"];
const CUTS: readonly BiquadFilterType[] = ["bandpass", "lowpass", "highpass"];
const GRAINS = {
  white: () => Math.random() * 2 - 1,
  brown: (last: number) => (last + (Math.random() * 2 - 1) * 0.06) / 1.004,
  crackle: (last: number) => (Math.random() < 0.003 ? (Math.random() * 2 - 1) ** 3 * 3 : last * -0.72),
};
const QUIET = 0.0001;
const TAIL = 3.2;

interface Bus {
  dry: GainNode;
  wet: GainNode;
}

interface Voice {
  gain: number;
  attack: number;
  length: number;
  start: number;
  drive: number;
  wet: number;
  pan: number;
}

export class Synth {
  private readonly context = new AudioContext();
  private readonly output = this.context.createBiquadFilter();
  private readonly room = this.context.createConvolver();
  private readonly grains = new Map(Object.entries(GRAINS).map(([name, next]) => [name, this.fill(4, () => next)]));
  private readonly curves = new Map<number, Float32Array<ArrayBuffer>>();
  private bus: Bus | null = null;

  constructor() {
    const { context } = this;
    const master = context.createGain();
    master.gain.value = 0.4;
    this.output.type = "lowshelf";
    this.output.frequency.value = 130;
    this.output.gain.value = -7;
    this.output.connect(this.squash(-15, 4, 0.004, 0.2)).connect(this.squash(-6, 20, 0.001, 0.08)).connect(master).connect(context.destination);
    this.room.buffer = this.fill(TAIL, () => {
      let low = 0;
      return (_, at) => (low += (Math.random() * 2 - 1 - low) * (0.75 * (1 - at) ** 2 + 0.04)) * (1 - at) ** 4;
    });
    this.room.connect(this.output);
  }

  hush() {
    const { context } = this;
    for (const gain of this.bus ? [this.bus.dry, this.bus.wet] : []) gain.gain.setTargetAtTime(0, context.currentTime, 0.08);
    this.bus = { dry: context.createGain(), wet: context.createGain() };
    this.bus.dry.connect(this.output);
    this.bus.wet.connect(this.room);
  }

  noise(name: string, [from = 1, to = 1, q = 1, gain = 0, attack = 0, length = 0, delay = 0, drive = 0, wet = 0, pan = 0]: readonly number[]) {
    const { context } = this;
    const [grain = "", cut = ""] = name.split(" ");
    const start = context.currentTime + delay;
    const source = context.createBufferSource();
    source.buffer = this.grains.get(grain) ?? null;
    source.loop = true;
    const filter = this.filter(cut, q, from, to, start, length);
    source.connect(filter);
    this.play(filter, { gain, attack, length, start, drive, wet, pan });
    source.start(start, Math.random() * 3);
    source.stop(start + length + 0.1);
  }

  tone(
    wave: string,
    [from = 1, to = 1, gain = 0, attack = 0, length = 0, delay = 0, drive = 0, wet = 0, pan = 0, voices = 1, spread = 0, open = 0, shut = 0, ratio = 0, depth = 0]: readonly number[],
  ) {
    const { context } = this;
    const start = context.currentTime + delay;
    const end = start + length;
    const sum = open > 0 ? this.filter("lowpass", 0.9, open, shut, start, length) : context.createGain();
    const run = (type: OscillatorType, scale: number) => {
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(from * scale, start);
      oscillator.frequency.exponentialRampToValueAtTime(to * scale, end);
      oscillator.start(start);
      oscillator.stop(end + 0.1);
      return oscillator;
    };
    const bend = context.createGain();
    if (depth > 0) {
      bend.gain.setValueAtTime(depth * from, start);
      bend.gain.exponentialRampToValueAtTime(depth * to * 0.2, end);
      run("sine", ratio).connect(bend);
    }
    for (let i = 0; i < voices; i++) {
      const oscillator = run(WAVES.find((known) => known === wave) ?? "sine", 1);
      oscillator.detune.value = voices > 1 ? (i / (voices - 1) - 0.5) * 2 * spread : 0;
      if (depth > 0) bend.connect(oscillator.frequency);
      oscillator.connect(sum);
    }
    this.play(sum, { gain: gain / Math.sqrt(voices), attack, length, start, drive, wet, pan });
  }

  close() {
    void this.context.close();
  }

  private play(source: AudioNode, { gain, attack, length, start, drive, wet, pan }: Voice) {
    if (!this.bus) return;
    const { context } = this;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(QUIET, start);
    envelope.gain.exponentialRampToValueAtTime(1, start + attack);
    envelope.gain.exponentialRampToValueAtTime(QUIET, start + Math.max(length, attack + 0.05));
    const level = context.createGain();
    level.gain.value = gain;
    const place = context.createStereoPanner();
    place.pan.value = pan;
    source.connect(envelope);
    if (drive > 0) {
      const shaper = context.createWaveShaper();
      shaper.curve = this.curve(drive);
      envelope.connect(shaper).connect(level);
    } else {
      envelope.connect(level);
    }
    level.connect(place).connect(this.bus.dry);
    if (wet > 0) {
      const send = context.createGain();
      send.gain.value = wet;
      place.connect(send).connect(this.bus.wet);
    }
  }

  private filter(cut: string, q: number, from: number, to: number, start: number, length: number) {
    const filter = this.context.createBiquadFilter();
    filter.type = CUTS.find((known) => known === cut) ?? "bandpass";
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + length);
    return filter;
  }

  private squash(threshold: number, ratio: number, attack: number, release: number) {
    const node = this.context.createDynamicsCompressor();
    node.threshold.value = threshold;
    node.ratio.value = ratio;
    node.attack.value = attack;
    node.release.value = release;
    return node;
  }

  private curve(drive: number) {
    const known = this.curves.get(drive);
    if (known) return known;
    const curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * drive) / Math.tanh(drive));
    this.curves.set(drive, curve);
    return curve;
  }

  private fill(seconds: number, make: () => (last: number, at: number) => number) {
    const { sampleRate } = this.context;
    const buffer = this.context.createBuffer(2, sampleRate * seconds, sampleRate);
    for (const channel of [0, 1]) {
      const samples = buffer.getChannelData(channel);
      const next = make();
      let last = 0;
      for (let i = 0; i < samples.length; i++) samples[i] = last = next(last, i / samples.length);
    }
    return buffer;
  }
}
