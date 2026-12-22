import { BLAST, ICE, METEOR, SUN, TORNADO } from "./beats";
import type { SpellId } from "./spells";

export type Cue = SpellId | "landing";

interface Hiss {
  readonly from: number;
  readonly to: number;
  readonly q: number;
  readonly gain: number;
  readonly attack: number;
  readonly length: number;
  readonly delay?: number;
}

interface Voice {
  readonly noise?: Hiss | readonly Hiss[];
  readonly tones?: ReadonlyArray<{ from: number; to: number; gain: number; length: number; delay?: number; type?: OscillatorType }>;
}

const VOICES: Record<Cue, Voice> = {
  tornado: {
    noise: [
      { from: 160, to: 1100, q: 3, gain: 0.5, attack: TORNADO.rip, length: 5.5 },
      { from: 7000, to: 700, q: 0.6, gain: 1, attack: 0.002, length: 0.3, delay: TORNADO.rip },
      { from: 900, to: 60, q: 0.7, gain: 0.7, attack: 0.04, length: 2.2, delay: TORNADO.rip + TORNADO.freeze },
      { from: 2600, to: 400, q: 1, gain: 0.7, attack: 0.002, length: 0.12, delay: TORNADO.close },
    ],
    tones: [
      { from: 55, to: 130, gain: 0.25, length: 5 },
      { from: 130, to: 30, gain: 0.8, length: 1.2, delay: TORNADO.rip },
      ...[523, 659, 784, 988].map((from, i) => ({ from, to: from, gain: 0.05, length: 0.7, delay: TORNADO.arrive + i * 0.16, type: "triangle" as const })),
      { from: 190, to: 80, gain: 0.7, length: 0.16, delay: TORNADO.close },
    ],
  },
  "cold-snap": {
    noise: { from: 7000, to: 2400, q: 6, gain: 0.35, attack: 0.01, length: 0.7 },
    tones: [1318, 1975, 2637].map((from, i) => ({ from, to: from, gain: 0.06, length: 1.6, delay: 0.05 + i * 0.07 })),
  },
  "ice-wall": {
    noise: [
      { from: 700, to: 5200, q: 3, gain: 0.6, attack: 0.28, length: ICE.impact - ICE.slam, delay: ICE.slam },
      { from: 8200, to: 2600, q: 1.2, gain: 0.9, attack: 0.003, length: 0.35, delay: ICE.impact },
      { from: 5200, to: 900, q: 5, gain: 0.3, attack: 0.02, length: 1.6, delay: ICE.impact + ICE.freeze },
    ],
    tones: [
      { from: 196, to: 392, gain: 0.06, length: ICE.impact, type: "triangle" },
      { from: 150, to: 48, gain: 0.7, length: 0.6, delay: ICE.impact },
      ...[1568, 2349, 3136].map((from, i) => ({ from, to: from * 0.995, gain: 0.05, length: 2.4, delay: ICE.impact + i * 0.05 })),
      ...[988, 1175, 1480].map((from, i) => ({ from, to: from, gain: 0.04, length: 0.12, delay: ICE.wake + i * 0.38, type: "square" as const })),
    ],
  },
  "forge-spirits": {
    tones: [0.6, 0.93, 1.26, 1.58, 1.91].flatMap((delay) => [
      { from: 1240, to: 1180, gain: 0.08, length: 0.5, delay, type: "triangle" as const },
      { from: 2890, to: 2820, gain: 0.03, length: 0.35, delay },
    ]),
  },
  meteor: {
    noise: [
      { from: 3200, to: 500, q: 1.4, gain: 0.55, attack: METEOR.impact - 0.05, length: METEOR.impact },
      { from: 2600, to: 80, q: 0.7, gain: 0.95, attack: 0.004, length: 1.1, delay: METEOR.impact },
      { from: 150, to: 110, q: 1.2, gain: 0.7, attack: 0.3, length: METEOR.burst - METEOR.impact, delay: METEOR.impact },
      { from: 3400, to: 200, q: 0.8, gain: 0.55, attack: 0.004, length: 1.4, delay: METEOR.burst },
    ],
    tones: [
      { from: 120, to: 26, gain: 1, length: 1.5, delay: METEOR.impact },
      { from: 92, to: 34, gain: 0.6, length: 0.9, delay: METEOR.burst },
      ...METEOR.checks.flatMap((delay, i) => [
        { from: 170, to: 70, gain: 0.45, length: 0.18, delay },
        { from: [523, 659, 784, 1047][i]!, to: [523, 659, 784, 1047][i]!, gain: 0.08, length: 0.6, delay: delay + 0.03, type: "triangle" as const },
      ]),
    ],
  },
  "sun-strike": {
    noise: [
      { from: 2600, to: 3400, q: 9, gain: 0.3, attack: 0.2, length: 0.6 },
      { from: 3200, to: 4200, q: 9, gain: 0.35, attack: 0.1, length: 0.4, delay: 0.8 },
      { from: 90, to: 420, q: 4, gain: 0.7, attack: SUN.lock - SUN.call - 0.1, length: SUN.lock - SUN.call, delay: SUN.call },
      { from: 9000, to: 1200, q: 0.5, gain: 1, attack: 0.002, length: 0.3, delay: SUN.impact },
      { from: 1900, to: 60, q: 0.6, gain: 1, attack: 0.03, length: 2.4, delay: SUN.impact + SUN.freeze },
      { from: 420, to: 260, q: 1.6, gain: 0.7, attack: 0.05, length: SUN.fade - SUN.impact, delay: SUN.impact + SUN.freeze },
      { from: 3000, to: 1400, q: 5, gain: 0.14, attack: 0.4, length: 2.6, delay: SUN.fade },
    ],
    tones: [
      { from: 1180, to: 1760, gain: 0.07, length: 0.14, delay: SUN.call, type: "triangle" },
      ...[0.9, 1.2, 1.46, 1.66].flatMap((delay) => [
        { from: 74, to: 38, gain: 0.8, length: 0.2, delay },
        { from: 62, to: 34, gain: 0.45, length: 0.16, delay: delay + 0.11 },
      ]),
      ...[92.5, 98, 138.6].map((from) => ({ from, to: from * 1.06, gain: 0.1, length: 1.3, delay: SUN.open, type: "sawtooth" as const })),
      { from: 3520, to: 3500, gain: 0.05, length: 0.5, delay: SUN.lock },
      { from: 190, to: 22, gain: 1, length: 2.2, delay: SUN.impact },
      { from: 55, to: 27, gain: 0.6, length: 2.6, delay: SUN.impact + SUN.freeze },
      ...[0, 0.2].map((later) => ({ from: 165, to: 160, gain: 0.16, length: 0.14, delay: SUN.buzz + later, type: "square" as const })),
      ...[784, 1175].map((from, i) => ({ from, to: from, gain: 0.07, length: 0.9, delay: SUN.buzz + 0.05 + i * 0.12, type: "triangle" as const })),
    ],
  },
  "deafening-blast": {
    noise: [
      { from: 240, to: 5200, q: 2.4, gain: 0.45, attack: BLAST.gathered - 0.04, length: BLAST.gathered },
      { from: 6200, to: 900, q: 0.6, gain: 1, attack: 0.004, length: 0.22, delay: BLAST.impact },
      { from: 2400, to: 70, q: 0.7, gain: 0.8, attack: 0.03, length: 2.6, delay: BLAST.impact + BLAST.freeze },
    ],
    tones: [
      { from: 110, to: 880, gain: 0.07, length: BLAST.gathered, type: "sawtooth" },
      { from: 165, to: 1320, gain: 0.04, length: BLAST.gathered, type: "triangle" },
      { from: 170, to: 24, gain: 1, length: 1.9, delay: BLAST.impact },
      { from: 62, to: 31, gain: 0.5, length: 2.4, delay: BLAST.impact + BLAST.freeze },
      ...[440, 659, 880].map((from, i) => ({ from, to: from, gain: 0.04, length: 2.2, delay: BLAST.impact + 0.3 + i * 0.09 })),
    ],
  },
  landing: {
    noise: { from: 1800, to: 90, q: 0.8, gain: 0.7, attack: 0.004, length: 0.5 },
    tones: [
      { from: 140, to: 34, gain: 0.9, length: 0.8 },
      ...[659, 988].map((from, i) => ({ from, to: from, gain: 0.05, length: 1.1, delay: 0.08 + i * 0.09, type: "triangle" as const })),
    ],
  },
  "ghost-walk": {
    noise: { from: 500, to: 1500, q: 8, gain: 0.35, attack: 1, length: 3 },
    tones: [440, 554, 659].map((from, i) => ({ from, to: from * 0.98, gain: 0.05, length: 3, delay: i * 0.12 })),
  },
  emp: {
    noise: { from: 200, to: 5200, q: 5, gain: 0.3, attack: 2.5, length: 2.8 },
    tones: [
      { from: 45, to: 260, gain: 0.25, length: 2.7, type: "sawtooth" },
      { from: 190, to: 26, gain: 0.8, length: 1.4, delay: 2.7 },
    ],
  },
  alacrity: {
    noise: { from: 900, to: 5200, q: 3, gain: 0.25, attack: 0.3, length: 1 },
    tones: [523, 659, 784, 1047].map((from, i) => ({ from, to: from, gain: 0.06, length: 0.7, delay: i * 0.08, type: "triangle" as const })),
  },
};

export function createSound() {
  const context = new AudioContext();
  const output = context.createDynamicsCompressor();
  const master = context.createGain();
  master.gain.value = 0.42;
  output.connect(master).connect(context.destination);
  const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  let playing: GainNode | undefined;

  const envelope = (bus: GainNode, start: number, attack: number, length: number, gain: number) => {
    const node = context.createGain();
    node.gain.setValueAtTime(0.0001, start);
    node.gain.exponentialRampToValueAtTime(gain, start + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(length, attack + 0.05));
    node.connect(bus);
    return node;
  };

  return {
    play(id: Cue) {
      const now = context.currentTime;
      playing?.gain.setTargetAtTime(0, now, 0.08);
      const bus = context.createGain();
      bus.connect(output);
      playing = bus;
      const voice = VOICES[id];
      for (const { from, to, q, gain, attack, length, delay = 0 } of [voice.noise ?? []].flat()) {
        const start = now + delay;
        const source = context.createBufferSource();
        source.buffer = noise;
        source.loop = true;
        const filter = context.createBiquadFilter();
        filter.type = "bandpass";
        filter.Q.value = q;
        filter.frequency.setValueAtTime(from, start);
        filter.frequency.exponentialRampToValueAtTime(to, start + length);
        source.connect(filter).connect(envelope(bus, start, attack, length, gain));
        source.start(start);
        source.stop(start + length + 0.1);
      }
      for (const { from, to, gain, length, delay = 0, type = "sine" } of voice.tones ?? []) {
        const start = now + delay;
        const oscillator = context.createOscillator();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(from, start);
        oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
        oscillator.connect(envelope(bus, start, 0.01, length, gain));
        oscillator.start(start);
        oscillator.stop(start + length + 0.1);
      }
    },
    close() {
      void context.close();
    },
  };
}

export type Sound = ReturnType<typeof createSound>;
