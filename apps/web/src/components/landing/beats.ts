export const BLAST = {
  gathered: 0.92,
  impact: 1.12,
  freeze: 0.09,
  relicsReturn: 3.1,
  duration: 5.4,
} as const;

export const TORNADO = {
  rip: 0.95,
  freeze: 0.07,
  arrive: 1.9,
  wake: 2.5,
  close: 3.4,
  duration: 7,
} as const;

export const ICE = {
  slam: 0.82,
  impact: 1.16,
  freeze: 0.1,
  wake: 2.1,
  duration: 6,
} as const;

export const METEOR = {
  impact: 1.05,
  freeze: 0.08,
  checks: [1.8, 2.3, 2.8, 3.3],
  burst: 3.85,
  duration: 6.2,
} as const;

export const SUN = {
  call: 0.6,
  open: 0.95,
  lock: 1.75,
  impact: 2.35,
  freeze: 0.11,
  fade: 3.3,
  buzz: 3.75,
  duration: 7,
} as const;
