import type { OKLCH } from './engine';

const unit = (value: number) => Math.max(0, Math.min(1, value));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function oklabDistance(a: OKLCH, b: OKLCH) {
  const angle = (a.H - b.H) * Math.PI / 180;
  const chromaticDistance = (a.C - b.C) ** 2 + 2 * a.C * b.C * (1 - Math.cos(angle));
  return Math.sqrt((a.L - b.L) ** 2 + chromaticDistance);
}

export const PALETTE_QUALITY_WEIGHTS = {
  harmony: .13, lightness: .16, chroma: .13, balance: .15,
  distinction: .23, usability: .12, gamut: .08,
} as const;

type Sample = {
  hex: string;
  actual: OKLCH;
  target: OKLCH;
  gamutLoss: number;
  luminance: number;
};

/** The dimensions describe fit to the creative brief, on a range from 0 to 1. */
export function evaluatePaletteCandidate(samples: Sample[], mode = 'visual') {
  const pairs = samples.flatMap((a, i) => samples.slice(i + 1).map(b => ({ a, b, distance: oklabDistance(a.actual, b.actual) })));
  const hueFidelity = mean(samples.map(({ actual, target }) => {
    const angle = (actual.H - target.H) * Math.PI / 180;
    return 1 - unit(actual.C / .1) * (1 - Math.cos(angle)) / 2;
  }));
  const hueCoherence = mean(pairs.map(({ a, b }) => {
    const angle = (a.actual.H - b.actual.H) * Math.PI / 180;
    const separation = Math.acos(Math.cos(angle)) * 180 / Math.PI;
    // Nearby saturated hues can compete when they occupy the same tonal band.
    // The penalty falls away for near-identical and clearly separated hues.
    const competingHues = unit(separation / 18) * unit((65 - separation) / 42);
    const competingWeight = unit(Math.min(a.actual.C, b.actual.C) / .16) *
      (1 - unit(Math.abs(a.actual.L - b.actual.L) / .22));
    return 1 - competingHues * competingWeight;
  }));
  const quality = {
    harmony: .65 * hueFidelity + .35 * hueCoherence,
    lightness: 1 - mean(samples.map(({ actual, target }) => unit(Math.abs(actual.L - target.L) / .18))),
    chroma: 1 - mean(samples.map(({ actual, target }) => unit(Math.abs(actual.C - target.C) / .13))),
    balance: mean(pairs.map(({ a, b }) => {
      const actualGap = a.actual.C - b.actual.C;
      const targetGap = a.target.C - b.target.C;
      return 1 - unit(Math.abs(actualGap - targetGap) / .16);
    })),
    distinction: Math.min(...pairs.map(({ distance }) => unit(distance / (mode === 'minimal' ? .08 : .125)))),
    // Useful tonal coverage is a design heuristic. Actual text and component
    // readability is measured separately on the derived interface roles.
    usability: unit((Math.max(...samples.map(s => s.actual.L)) -
      Math.min(...samples.map(s => s.actual.L))) / .65),
    gamut: 1 - mean(samples.map(({ gamutLoss }) => unit(gamutLoss))),
  };
  const duplicate = new Set(samples.map(({ hex }) => hex.toUpperCase())).size !== samples.length;
  const weights = { ...PALETTE_QUALITY_WEIGHTS };
  if (mode === 'minimal' || mode === 'luxury') {
    weights.chroma += .07;
    weights.lightness += .04;
    weights.distinction -= .11;
  } else if (mode === 'poster' || mode === 'cyberpunk') {
    weights.balance += .06;
    weights.usability += .04;
    weights.harmony -= .10;
  }
  if (mode === 'visual') {
    weights.harmony += .07;
    weights.distinction -= .07;
  } else if (mode === 'exploratory') {
    weights.harmony -= .06;
    weights.distinction += .06;
  }
  if (mode === 'cyberpunk') {
    const [, , lead, support, spark] = samples.map(sample => sample.actual);
    const strongestSupport = Math.max(support.C, spark.C);
    quality.balance = .6 * quality.balance + .4 * unit((lead.C - strongestSupport) / .055);
  }
  if (mode === 'poster') {
    const [lead, support, punch] = samples.map(sample => sample.actual);
    const separation = Math.min(support.L - lead.L, lead.L - punch.L);
    quality.balance = .6 * quality.balance + .4 * unit(separation / .12);
  }
  const rank = (Object.keys(quality) as (keyof typeof quality)[])
    .reduce((sum, key) => sum + quality[key] * weights[key], 0);
  return { quality, rank, duplicate };
}
