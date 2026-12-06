import { preserveStatusSeparation } from './status';
import { oklabDistance } from './quality';
import { derivePalette, deriveVisualPalette, hexToRgb, rgbToOKLCH, type CreativeSwatch, type RolePalette } from './engine';

export type PaletteSettings = {
  seed: string;
  harmony: string;
  visualMode: string;
  variation: string;
  darkMode: boolean;
  roleLocks: RolePalette;
  creativeLocks: RolePalette;
};
export type PaletteSnapshot = PaletteSettings & { roles: RolePalette; creative: CreativeSwatch[] };

export function buildPalette(settings: PaletteSettings, previous?: PaletteSnapshot): PaletteSnapshot {
  const { seed, harmony, visualMode, variation, darkMode, roleLocks, creativeLocks } = settings;
  const sameCreativeSettings = previous && previous.seed === seed && previous.harmony === harmony &&
    previous.visualMode === visualMode && previous.variation === variation &&
    Object.keys(previous.creativeLocks).length === Object.keys(creativeLocks).length &&
    Object.entries(creativeLocks).every(([key, hex]) => previous.creativeLocks[key] === hex);
  const creative = sameCreativeSettings ? previous.creative : deriveVisualPalette(seed, harmony, visualMode, variation, creativeLocks);
  const generated = derivePalette(seed, darkMode, harmony, roleLocks, variation, { mode: visualMode, swatches: creative });
  const roles = preserveStatusSeparation(generated, seed, darkMode, harmony, roleLocks, variation);
  return { ...settings, creative, roles };
}

/**
 * For Generate, try a bounded set of reproducible recipes when a new direction
 * lands too close to the displayed swatches. Persist the chosen variation so
 * reload and sharing reproduce it without requiring the preceding snapshot.
 */
export function buildDistinctPalette(settings: PaletteSettings, previous: CreativeSwatch[]): PaletteSnapshot {
  const unlockedCount = previous.filter(swatch => !settings.creativeLocks[swatch.index]).length;
  let best = buildPalette(settings);
  if (!unlockedCount) return best;
  const movable = previous.filter(swatch => !settings.creativeLocks[swatch.index] &&
    !(swatch.index === 0 && ['visual', 'exploratory'].includes(settings.visualMode)));
  const minimum = settings.visualMode === 'minimal' ? .018 : .035;
  const measure = (snapshot: PaletteSnapshot) => {
    const distances = movable.map(swatch => oklabDistance(
      rgbToOKLCH(hexToRgb(swatch.hex)), rgbToOKLCH(hexToRgb(snapshot.creative[swatch.index].hex))));
    const changed = distances.filter(distance => distance >= minimum).length;
    return { changed, mean: distances.reduce((sum, distance) => sum + distance, 0) / Math.max(1, distances.length) };
  };
  let score = measure(best);
  for (let attempt = 1; attempt <= 12 && score.changed < Math.min(3, movable.length); attempt++) {
    const next = buildPalette({ ...settings, variation: `${settings.variation.slice(0, 120)}-${attempt}` });
    const candidate = measure(next);
    if (candidate.changed > score.changed || candidate.changed === score.changed && candidate.mean > score.mean) {
      best = next;
      score = candidate;
    }
  }
  return best;
}

export type PaletteRequest = { id: number; settings: PaletteSettings; previous?: CreativeSwatch[] };
export type PaletteResponse = { id: number } & ({ snapshot: PaletteSnapshot } | { error: string });

/** One message handler for a worker and callers that generate on the main thread. */
export function generatePaletteRequest(request: PaletteRequest, previous?: PaletteSnapshot): PaletteResponse {
  const { id, settings, previous: swatches } = request;
  try {
    return { id, snapshot: swatches ? buildDistinctPalette(settings, swatches) : buildPalette(settings, previous) };
  } catch (error) {
    return { id, error: error instanceof Error ? error.message : 'Palette generation failed.' };
  }
}
