import type { SpellId } from "./spells";

interface Voice {
  readonly noise?: { from: number; to: number; q: number; gain: number; attack: number; length: number; delay?: number };
  readonly tones?: ReadonlyArray<{ from: number; to: number; gain: number; length: number; delay?: number; type?: OscillatorType }>;
}

const VOICES: Record<SpellId, Voice> = {
  tornado: {
    noise: { from: 180, to: 900, q: 3, gain: 0.5, attack: 1.2, length: 4.5 },
    tones: [{ from: 60, to: 110, gain: 0.2, length: 4 }],
  },
  "cold-snap": {
    noise: { from: 7000, to: 2400, q: 6, gain: 0.35, attack: 0.01, length: 0.7 },
    tones: [1318, 1975, 2637].map((from, i) => ({ from, to: from, gain: 0.06, length: 1.6, delay: 0.05 + i * 0.07 })),
  },
  "ice-wall": {
    noise: { from: 900, to: 4200, q: 4, gain: 0.35, attack: 0.5, length: 1.5 },
    tones: [784, 988, 1175, 1568].map((from, i) => ({ from, to: from, gain: 0.05, length: 1.2, delay: i * 0.22 })),
  },
  "forge-spirits": {
    tones: [0.6, 0.93, 1.26, 1.58, 1.91].flatMap((delay) => [
      { from: 1240, to: 1180, gain: 0.08, length: 0.5, delay, type: "triangle" as const },
      { from: 2890, to: 2820, gain: 0.03, length: 0.35, delay },
    ]),
  },
  meteor: {
    noise: { from: 2600, to: 90, q: 1, gain: 0.8, attack: 1.15, length: 3.6 },
    tones: [{ from: 95, to: 28, gain: 0.8, length: 1.3, delay: 1.22 }],
  },
  "sun-strike": {
    noise: { from: 5200, to: 240, q: 0.8, gain: 0.7, attack: 0.02, length: 1.8, delay: 1.33 },
    tones: [
      { from: 220, to: 880, gain: 0.07, length: 1.35 },
      { from: 130, to: 34, gain: 0.8, length: 1.2, delay: 1.34 },
    ],
  },
  "deafening-blast": {
    noise: { from: 3000, to: 130, q: 0.7, gain: 0.85, attack: 0.02, length: 1.6, delay: 0.6 },
    tones: [
      { from: 150, to: 30, gain: 0.8, length: 1.2, delay: 0.6 },
      { from: 330, to: 660, gain: 0.06, length: 0.6, type: "sawtooth" },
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
    play(id: SpellId) {
      const now = context.currentTime;
      playing?.gain.setTargetAtTime(0, now, 0.08);
      const bus = context.createGain();
      bus.connect(output);
      playing = bus;
      const voice = VOICES[id];
      if (voice.noise) {
        const { from, to, q, gain, attack, length, delay = 0 } = voice.noise;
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
