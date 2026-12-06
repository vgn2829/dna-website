import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDistinctPalette, buildPalette, generatePaletteRequest, type PaletteSettings } from './generation';
import { evaluatePaletteCandidate, oklabDistance, PALETTE_QUALITY_WEIGHTS } from './quality';
import { contrast, hexToRgb, rgbToOKLCH, tonalScale } from './engine';
import { moodCss } from '../export';
import { statusDistance } from './status';
import fixtures from './parity-fixtures.json';

const statusRoles = new Set(['success', 'successBg', 'error', 'errorBg']);
const neutralRoles = new Set(['bg', 'surface', 'surfaceElevated', 'text', 'textMuted', 'border']);
const values = (snapshot: ReturnType<typeof buildPalette>) => snapshot.creative.map(swatch => swatch.hex);
const chroma = (hex: string) => rgbToOKLCH(hexToRgb(hex)).C;

describe('original worktree parity', () => {
  it.each(fixtures.map(({ input, ...fixture }) => ({ ...fixture, ...input })))(
    '$visualMode $harmony $seed $variation', ({ swatches, light, dark, reroll, lockedSwatches, lockedLight, lockedDark, protectedDigest, ...source }) => {
      const input = source as PaletteSettings;
      const grey = chroma(input.seed) < .02;
      const protectedHue = input.seed === '#6366F1' && input.visualMode === 'visual' && input.harmony === 'analogous';
      const generated: [string[], ReturnType<typeof buildPalette>["roles"]][] = [];
      let selected = "";
      let rerolled: string[] = [];
      for (const locks of [false, true]) {
        const settings = locks ? {
          ...input, creativeLocks: { ...input.creativeLocks, 2: '#ABCDEF' }, roleLocks: { ...input.roleLocks, accent: '#123456' },
        } : input;
        const expectedSwatches = locks ? lockedSwatches : swatches;
        for (const darkMode of [false, true]) {
          const request = { ...settings, darkMode };
          const snapshot = buildPalette(request);
          generated.push([values(snapshot), snapshot.roles]);
          expect(buildPalette(request)).toEqual(snapshot);
          expect(statusDistance(snapshot.roles)).toBeGreaterThan(.12);
          for (const key of ['success', 'error']) {
            expect(contrast(snapshot.roles[key], snapshot.roles[key + 'Bg'])).toBeGreaterThanOrEqual(4.5);
          }
          snapshot.creative.forEach(({ index, name, hex }) => {
            if (settings.creativeLocks[index]) expect(hex).toBe(settings.creativeLocks[index]);
            else if (protectedHue && index === 1) expect(Math.abs(rgbToOKLCH(hexToRgb(hex)).H - 307.1)).toBeLessThan(3);
            else if (grey && /^(Shade|Paper|Depth|Base|Ivory|Mist|Stone|Ink|Void|Panel)$/.test(name)) expect(chroma(hex)).toBe(0);
            else expect(hex).toBe(expectedSwatches[index]);
          });
          const expected = darkMode ? (locks ? lockedDark : dark) : (locks ? lockedLight : light);
          for (const [role, original] of Object.entries(expected)) {
            if (settings.roleLocks[role]) expect(snapshot.roles[role]).toBe(settings.roleLocks[role]);
            else if (grey && neutralRoles.has(role)) expect(chroma(snapshot.roles[role])).toBe(0);
            else if (!grey && !protectedHue && !statusRoles.has(role)) expect(snapshot.roles[role]).toBe(original);
          }
        }
        if (locks) {
          const initial = buildPalette(settings);
          const next = { ...settings, variation: 'v-parity' };
          const trial = buildDistinctPalette(next, initial.creative);
          selected = trial.variation;
          rerolled = values(trial);
          const worker = generatePaletteRequest({ id: 9, settings: next, previous: initial.creative });
          expect(worker).toEqual({ id: 9, snapshot: trial });
          expect(trial.creative[2].hex).toBe('#ABCDEF');
          expect(trial.roles.accent).toBe('#123456');
          if (!grey && !protectedHue) expect(trial.variation).toBe(reroll);
        }
      }
      const digest = createHash("sha256").update(JSON.stringify([generated, selected, rerolled])).digest("hex");
      expect(digest).toBe(protectedDigest);
    },
  );

  it('ranks candidates using all seven local quality dimensions', () => {
    const snapshot = buildPalette(fixtures[0].input as PaletteSettings);
    const samples = snapshot.creative.map(({ hex }) => {
      const actual = rgbToOKLCH(hexToRgb(hex));
      return { hex, actual, target: actual, gamutLoss: 0, luminance: actual.L };
    });
    const result = evaluatePaletteCandidate(samples);
    expect(Object.keys(result.quality).sort()).toEqual(Object.keys(PALETTE_QUALITY_WEIGHTS).sort());
    expect(result.quality.gamut).toBe(1);
    const duplicate = evaluatePaletteCandidate([samples[0], samples[0], ...samples.slice(2)]);
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.quality.distinction).toBe(0);
    expect(result.rank).toBeGreaterThan(duplicate.rank);
    expect(oklabDistance(samples[0].actual, samples[1].actual)).toBeGreaterThan(0);
  });
});

afterEach(() => vi.unstubAllGlobals());

it('uses the same generation and error contract in the worker entry point', async () => {
  const scope = { onmessage: (_event: MessageEvent) => {}, postMessage: vi.fn() };
  vi.stubGlobal('self', scope);
  await import('./generation.worker');
  const settings = fixtures[97].input as PaletteSettings;
  const snapshot = buildPalette(settings);
  scope.onmessage({ data: { id: 1, settings } } as MessageEvent);
  expect(scope.postMessage).toHaveBeenLastCalledWith({ id: 1, snapshot });
  scope.onmessage({ data: { id: 2, settings: { ...settings, seed: 'invalid' } } } as MessageEvent);
  expect(scope.postMessage).toHaveBeenLastCalledWith({ id: 2, error: expect.any(String) });
  scope.onmessage({ data: { id: 3, settings } } as MessageEvent);
  expect(scope.postMessage).toHaveBeenLastCalledWith({ id: 3, snapshot });
  expect(values(snapshot)[2]).toBe('#ABCDEF');
});

it('exports the same version-two tonal values that the studio displays', () => {
  const hex = '#156D80';
  const css = moodCss({ swatches: [{ role: 'Lead', hex }], includeScales: true, local: true });
  for (const step of tonalScale(hex)) expect(css).toContain(`--palette-lead-${step.step}: ${step.hex};`);
});
