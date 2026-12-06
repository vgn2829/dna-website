import { evaluatePaletteCandidate, oklabDistance } from './quality';
import { ColorSpace, contrastWCAG21, deltaE2000, getLuminance, sRGB, OKLCH, OKLab, Lab } from 'colorjs.io/fn';
// Register only the spaces needed by the functional API. APCA is not imported into the product bundle.
for (const space of [sRGB, OKLCH, OKLab, Lab]) ColorSpace.register(space);
const rgbColor = (rgb: RGB) => ({ space: sRGB, coords: [rgb.r, rgb.g, rgb.b] as [number, number, number], alpha: 1 });
export type RGB = { r: number; g: number; b: number };
export type OKLCH = { L: number; C: number; H: number };
export type RolePalette = Record<string, string>;
export type CreativeSwatch = { index: number; hex: string; name: string };
export function clamp(v: number, min = 0, max = 1) { return Math.max(min, Math.min(max, v)); }
export function validHex(value: unknown): value is string { return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value); }
export function hexToRgb(hex: string): RGB {
  if (!validHex(hex)) throw new Error('Enter a six-digit hex colour, for example #6366F1');
  const value = Number.parseInt(hex.slice(1), 16);
  return { r: (value >> 16) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255 };
}
export function rgbToHex(rgb: RGB): string {
  return '#' + [rgb.r, rgb.g, rgb.b].map(v => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// ── OKLab ↔ linear sRGB (Ottosson 2020 reference matrices) ───────────────────
// Implemented directly so gamut mapping can test the exact linear-light cube
// without a library round trip per bisection step. Cross-checked against
// colorjs.io in palette-engine.test.ts.
const toLinear = (v: number) => { const a = Math.abs(v); return Math.sign(v) * (a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4); };
const toGamma = (v: number) => { const a = Math.abs(v); return Math.sign(v) * (a <= 0.0031308 ? 12.92 * a : 1.055 * a ** (1 / 2.4) - 0.055); };
/** Achromatic threshold: below this OKLCH chroma a colour has no usable hue. */
export const ACHROMATIC_CHROMA = 0.02;
export function linearRgbToOKLCH(r: number, g: number, b: number): OKLCH {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073970466 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(A, B);
  // Neutral greys carry floating-point noise in a/b; report them as hue 0.
  if (C < 1e-5) return { L, C: 0, H: 0 };
  return { L, C, H: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
}
export function oklchToLinearRgb({ L, C, H }: OKLCH): [number, number, number] {
  const h = H * Math.PI / 180, A = C * Math.cos(h), B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
// Well below half an 8-bit step in linear light (≈1.5e-4 near black), so values
// inside it quantise to the same hex after clamping; absorbs matrix round-off at
// cube corners such as pure blue.
const GAMUT_EPSILON = 1e-5;
export function isInSrgbGamut(c: OKLCH) { return oklchToLinearRgb(c).every(v => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON); }
/**
 * Maps an OKLCH colour into sRGB by reducing chroma only, at constant L and H
 * (bisection on the linear-light cube). Unlike CSS Color 4's final clip, this
 * never moves hue or lightness, so harmony angles and tonal steps survive
 * gamut mapping exactly; only 8-bit quantisation remains.
 */
export function gamutMapOKLCH(c: OKLCH): OKLCH {
  const L = clamp(c.L), H = ((c.H % 360) + 360) % 360, C = Math.max(0, c.C);
  if (L <= 0 || L >= 1) return { L, C: 0, H };
  if (isInSrgbGamut({ L, C, H })) return { L, C, H };
  let lo = 0, hi = C;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (isInSrgbGamut({ L, C: mid, H })) lo = mid; else hi = mid; }
  return { L, C: lo, H };
}
export function rgbToOKLCH(rgb: RGB): OKLCH { return linearRgbToOKLCH(toLinear(rgb.r), toLinear(rgb.g), toLinear(rgb.b)); }
export function oklchToHex(c: OKLCH): string {
  const [r, g, b] = oklchToLinearRgb(gamutMapOKLCH(c));
  return rgbToHex({ r: toGamma(clamp(r)), g: toGamma(clamp(g)), b: toGamma(clamp(b)) });
}
const hexToOKLCH = (hex: string) => rgbToOKLCH(hexToRgb(hex));
/** CSS-ready OKLCH string, e.g. `oklch(62.4% 0.181 276.2)`. */
export function formatOKLCH(hex: string) {
  const { L, C, H } = hexToOKLCH(hex);
  return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${C < 1e-4 ? 0 : H.toFixed(1)})`;
}
export function wcagLuminance(c: RGB) { return getLuminance(rgbColor(c)); }
export function contrastRatio(a: RGB, b: RGB) { return contrastWCAG21(rgbColor(a), rgbColor(b)); }
export function contrast(a: string, b: string) { return contrastRatio(hexToRgb(a), hexToRgb(b)); }
export function foreground(background: string) { return contrast('#000000', background) >= contrast('#FFFFFF', background) ? '#000000' : '#FFFFFF'; }
export const HARMONY_MODES: Record<string, { label: string; description: string; getHues: (h: number) => { secondary: number; accent: number } }> = Object.fromEntries([
  ['complementary', 'Complementary', 180, 150], ['analogous', 'Analogous', 30, 330],
  ['triadic', 'Triadic', 120, 240], ['splitComplementary', 'Split Comp', 150, 210], ['tetradic', 'Tetradic', 90, 270],
].map(([key, label, secondary, accent]) => [key, { label: String(label), description: `OKLCH hue offsets +${secondary}° / +${accent}°`, getHues: (h: number) => ({ secondary: (h + Number(secondary)) % 360, accent: (h + Number(accent)) % 360 }) }]));
/** Seeded PRNG, scoped to a generation; never mutates global randomness. */
export function seededRandom(seed: string) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => { state += 0x6D2B79F5; let n = Math.imul(state ^ state >>> 15, 1 | state); n ^= n + Math.imul(n ^ n >>> 7, 61 | n); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
}
/** Searches BOTH directions against rounded, gamut-mapped output, returning the closest feasible lightness. */
export function findContrast(hue: number, chroma: number, background: string, target: number, minimum = 4.5) {
  if (!Number.isFinite(minimum) || minimum < 1 || minimum > 21) throw new Error('Contrast target must be between 1 and 21');
  const original = oklchToHex({ L: target, C: chroma, H: hue });
  if (contrast(original, background) >= minimum) return { hex: original, possible: true };
  const candidates: { hex: string; distance: number }[] = [];
  for (const edge of [0, 1]) {
    if (contrast(oklchToHex({ L: edge, C: chroma, H: hue }), background) < minimum) continue;
    let fail = target, pass = edge;
    for (let i = 0; i < 28; i++) {
      const mid = (fail + pass) / 2;
      if (contrast(oklchToHex({ L: mid, C: chroma, H: hue }), background) >= minimum) pass = mid; else fail = mid;
    }
    candidates.push({ hex: oklchToHex({ L: pass, C: chroma, H: hue }), distance: Math.abs(pass - target) });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates.length ? { hex: candidates[0].hex, possible: true } : { hex: foreground(background), possible: false };
}
export const ROLE_PAIRS = [
  ['Text / BG', 'text', 'bg'], ['TextMuted / BG', 'textMuted', 'bg'], ['TextMuted / Surface', 'textMuted', 'surface'],
  ['Primary / BG', 'primary', 'bg'], ['Primary / Surface', 'primary', 'surface'], ['PrimaryFg / Primary', 'primaryFg', 'primary'],
  ['Secondary / BG', 'secondary', 'bg'], ['Accent / BG', 'accent', 'bg'], ['Text / Surface', 'text', 'surface'],
  ['Text / SurfaceElevated', 'text', 'surfaceElevated'], ['TextMuted / SurfaceElevated', 'textMuted', 'surfaceElevated'],
  ['Success / SuccessBg', 'success', 'successBg'], ['Error / ErrorBg', 'error', 'errorBg'], ['Warning / WarningBg', 'warning', 'warningBg'], ['Info / InfoBg', 'info', 'infoBg'],
];
export function repairRoles(palette: RolePalette, locked: RolePalette = {}) {
  const result = { ...palette, ...locked };
  for (const [fg, backgrounds] of [
    ['text', ['bg', 'surface', 'surfaceElevated']], ['textMuted', ['bg', 'surface', 'surfaceElevated']], ['primary', ['bg', 'surface']],
    ['secondary', ['bg', 'surface']], ['accent', ['bg', 'surface']], ['success', ['successBg']], ['warning', ['warningBg']], ['error', ['errorBg']], ['info', ['infoBg']],
  ] as [string, string[]][]) {
    if (locked[fg]) continue;
    if (backgrounds.every(bg => contrast(result[fg], result[bg]) >= 4.5)) continue;
    const start = hexToOKLCH(result[fg]);
    const candidates = Array.from({ length: 1001 }, (_, i) => i / 1000).sort((a, b) => Math.abs(a - start.L) - Math.abs(b - start.L));
    for (const L of candidates) {
      const hex = oklchToHex({ ...start, L });
      if (backgrounds.every(bg => contrast(hex, result[bg]) >= 4.5)) { result[fg] = hex; break; }
    }
  }
  if (!locked.primaryFg) result.primaryFg = foreground(result.primary);
  return result;
}
export function derivePalette(seedHex: string, darkMode: boolean, harmonyKey: string, lockedColors: RolePalette = {}, randomSeed = seedHex, creativeTheme?: { mode: string; swatches: CreativeSwatch[] }): RolePalette {
  const seed = rgbToOKLCH(hexToRgb(seedHex));
  const harmony = Object.prototype.hasOwnProperty.call(HARMONY_MODES, harmonyKey) ? HARMONY_MODES[harmonyKey] : null; if (!harmony) throw new Error('Unknown harmony');
  for (const value of Object.values(lockedColors)) hexToRgb(value);
  const random = seededRandom(randomSeed), C = Math.min(.22, seed.C);
  // A grey seed has no hue to build a harmony from. Primary stays neutral (it is
  // the user's choice); secondary/accent keep the selected harmony angles around
  // a hue chosen by the reproducible variation, so Generate still explores.
  const achromatic = seed.C < ACHROMATIC_CHROMA, anchorHue = achromatic ? random() * 360 : seed.H;
  const hues = harmony.getHues(anchorHue), brandC = achromatic ? .12 : C;
  const theme = creativeTheme && getThemeSources(creativeTheme.mode, creativeTheme.swatches);
  const neutral = theme?.neutral ?? seed;
  const tint = theme ? clamp(neutral.C * .46 + .005, .006, .033) : .008;
  const make = (L: number, chroma = achromatic ? 0 : tint, H = neutral.H) => oklchToHex({ L, C: chroma, H });
  const role = (source: OKLCH | undefined, H: number, chroma: number, tone: number, emphasis: number) => {
    const L = source ? (darkMode ? .72 : .48) + (source.L - .55) * .20 + emphasis : tone;
    return findContrast(source ? (source.C >= .009 ? source.H : neutral.H) : H, source?.C ?? chroma, lockedColors.bg ?? bg,
      source ? clamp(L, 0, .88) : L, 4.5).hex;
  };
  const bg = make(darkMode ? .15 : .98), palette: RolePalette = {
    bg, surface: make(darkMode ? .20 : .95), surfaceElevated: make(darkMode ? .25 : .92),
    text: make(darkMode ? .95 : .13), textMuted: make(darkMode ? .72 : .4), border: make(darkMode ? .4 : .76),
    primary: role(theme?.primary, seed.H, C, seed.L, 0), primaryFg: '#FFFFFF',
    secondary: role(theme?.secondary, hues.secondary, brandC * .7, .50 + random() * .12, darkMode ? -.045 : .025),
    accent: role(theme?.accent, hues.accent, brandC * .9, .55 + random() * .1, darkMode ? .055 : -.045),
  };
  for (const [key, family] of [['success', 145], ['warning', 75], ['error', 25], ['info', 240]] as const) {
    const H = family + (theme ? 7 * Math.sin((neutral.H - family) * Math.PI / 180) : 0);
    const semanticChroma = theme ? clamp(.11 + theme.primary.C * .35, .12, .18) : .16;
    palette[key + 'Bg'] = make(darkMode ? .26 : .92, semanticChroma * .22, H);
    palette[key] = findContrast(H, semanticChroma, palette[key + 'Bg'], darkMode ? .75 : .4).hex;
  }
  const validLocks = Object.fromEntries(Object.entries(lockedColors).filter(([key]) => Object.prototype.hasOwnProperty.call(palette, key)));
  return repairRoles(palette, validLocks);
}
export const SHOWCASE_PAIRS = [
  ['Secondary / Surface', 'secondary', 'surface', 4.5],
  ['Accent / Surface', 'accent', 'surface', 4.5],
  ['Focus / Elevated Surface', 'primary', 'surfaceElevated', 3],
] as const;

const CONTRAST_CHECKS = [...ROLE_PAIRS.map(([name, fg, bg]) => [name, fg, bg, 4.5] as const), ...SHOWCASE_PAIRS];

export function scorePalette(palette: RolePalette) {
  const pairs = Object.fromEntries(CONTRAST_CHECKS.map(([name, fg, bg, minimum]) => {
    const ratio = contrast(palette[fg], palette[bg]);
    const cr = ratio.toFixed(2);
    const roundsUpToThreshold = [3, 4.5, 7].some(threshold => Number(cr) === threshold && ratio < threshold);
    const displayRatio = roundsUpToThreshold ? `< ${cr}` : cr;
    return [name, { fg, bg, minimum, ratio, cr, displayRatio, score: Number(ratio >= minimum) }];
  }));
  const roles = ['primary', 'secondary', 'accent'];
  const distances = roles.flatMap((role, i) => roles.slice(i + 1)
    .map(other => Math.min(1, deltaE2000(palette[role], palette[other]) / 30)));
  return {
    score: Math.round(Object.values(pairs).filter(pair => pair.score).length / CONTRAST_CHECKS.length * 100),
    pairs,
    dScore: Math.round(distances.reduce((total, distance) => total + distance, 0) / distances.length * 100),
  };
}

export function paletteWarnings(palette: RolePalette) {
  return CONTRAST_CHECKS.filter(([, fg, bg, minimum]) => contrast(palette[fg], palette[bg]) < minimum)
    .map(([name, , , minimum]) => `${name} is below ${minimum}:1. Unlock or edit these roles to resolve the constraint.`);
}
/** Creative palette personalities. Tones/chroma are per swatch; hue slots name harmony roles. */
type CreativeProfile = { label: string; description: string; roles: string[]; tones: number[]; chroma: number[]; hueSlots: ('seed' | 'secondary' | 'accent')[]; jitter: number; floor: number; anchorIsSeed?: boolean; relaxed?: boolean };
export const CREATIVE_MODES: Record<string, CreativeProfile> = {
  visual: { label: 'Visual', description: 'Your exact seed with a tonal range built around it', roles: ['Anchor', 'Companion', 'Shade', 'Accent', 'Paper'], tones: [.62, .78, .24, .54, .94], chroma: [1, .6, .35, .8, .08], hueSlots: ['seed', 'secondary', 'seed', 'accent', 'seed'], jitter: .06, floor: .06, anchorIsSeed: true },
  minimal: { label: 'Minimal', description: 'Tinted neutrals with one deliberate colour accent', roles: ['Paper', 'Mist', 'Stone', 'Ink', 'Accent'], tones: [.98, .87, .66, .30, .58], chroma: [.015, .025, .04, .04, .8], hueSlots: ['seed', 'seed', 'seed', 'seed', 'accent'], jitter: .03, floor: .12 },
  poster: { label: 'Poster', description: 'Saturated mid-tones carried by ink and paper', roles: ['Lead', 'Support', 'Punch', 'Ink', 'Paper'], tones: [.52, .64, .36, .16, .95], chroma: [1, .95, .85, .04, .02], hueSlots: ['seed', 'secondary', 'accent', 'seed', 'seed'], jitter: .05, floor: .14 },
  luxury: { label: 'Luxury', description: 'Tinted darks, a jewel tone and pale paper', roles: ['Base', 'Depth', 'Jewel', 'Patina', 'Ivory'], tones: [.14, .30, .49, .73, .91], chroma: [.02, .3, .72, .10, .04], hueSlots: ['seed', 'seed', 'accent', 'secondary', 'seed'], jitter: .04, floor: .10 },
  cyberpunk: { label: 'Cyberpunk', description: 'Near-black panels lit by three neon highlights', roles: ['Void', 'Panel', 'Neon', 'Glow', 'Spark'], tones: [.1, .19, .74, .68, .63], chroma: [.025, .035, 1, .9, .8], hueSlots: ['seed', 'seed', 'seed', 'secondary', 'accent'], jitter: .035, floor: .16 },
  exploratory: { label: 'Exploratory', description: 'Your exact seed with looser hue relationships', roles: ['Anchor', 'Companion', 'Shade', 'Accent', 'Paper'], tones: [.62, .78, .24, .54, .94], chroma: [1, .6, .35, .8, .08], hueSlots: ['seed', 'secondary', 'seed', 'accent', 'seed'], jitter: .06, floor: .06, anchorIsSeed: true, relaxed: true },
};
/** Highest in-gamut chroma at a lightness/hue. */
const maxChroma = (L: number, H: number) => gamutMapOKLCH({ L, C: .5, H }).C;
/**
 * sRGB cannot hold saturated yellows/greens when dark or blues when light. For a
 * vivid slot, step lightness outward (never hue) up to ±window until 75% of the
 * requested chroma fits; otherwise use the most chromatic lightness found.
 */
function fitVividTone(L: number, C: number, H: number, window = .15) {
  let best = L, bestC = maxChroma(L, H);
  if (bestC >= C * .75) return L;
  for (let d = .01; d <= window + 1e-9; d += .01) for (const candidate of [L - d, L + d]) {
    const t = clamp(candidate, .04, .985), available = maxChroma(t, H);
    if (available >= C * .75) return t;
    if (available > bestC) { best = t; bestC = available; }
  }
  return best;
}
const CANDIDATE_COUNT = 18;

/** Rank role-aware OKLCH candidates against a reproducible creative direction. */
export function deriveVisualPalette(seedHex: string, harmonyKey = 'complementary', paletteMode = 'visual', randomSeed = seedHex, locked: Record<string, string> = {}): CreativeSwatch[] {
  const seed = hexToOKLCH(seedHex);
  const harmony = Object.prototype.hasOwnProperty.call(HARMONY_MODES, harmonyKey) ? HARMONY_MODES[harmonyKey] : null;
  if (!harmony) throw new Error('Unknown harmony');
  for (const value of Object.values(locked)) hexToRgb(value);
  const profile = Object.prototype.hasOwnProperty.call(CREATIVE_MODES, paletteMode) ? CREATIVE_MODES[paletteMode] : CREATIVE_MODES.visual;
  const random = seededRandom(randomSeed);
  const achromatic = seed.C < ACHROMATIC_CHROMA;
  const baseH = achromatic ? random() * 360 : seed.H;
  const hues = harmony.getHues(baseH);
  const range = profile.relaxed ? 60 : 0;
  const slotHue = { seed: baseH, secondary: hues.secondary + (random() - .5) * range, accent: hues.accent + (random() - .5) * range };
  const baseC = Math.min(.24, Math.max(achromatic ? .12 : seed.C, profile.floor));
  // Choose a tonal direction once per variation. Ranking refines that direction
  // so a new variation does not converge on the same universal winner.
  const direction = random() * 2 - 1;
  const interpretation = Math.floor(random() * 4);
  const narratives = [
    [0, 180, 210, 145, 35],
    [0, 75, 30, 160, 55],
    [0, 320, 250, 350, 15],
    [0, 130, 225, 25, 60],
  ];
  const narrative = narratives[interpretation];
  const blendHue = (a: number, b: number, amount: number) =>
    a + (((b - a + 540) % 360) - 180) * amount;
  const targets = profile.tones.map((tone, index) => {
    const guidedHue = slotHue[profile.hueSlots[index]];
    const narrativeHue = baseH + narrative[index];
    let H = blendHue(narrativeHue, guidedHue, paletteMode === 'visual' ? .58 : paletteMode === 'exploratory' ? .20 : .30);
    if (harmonyKey === 'analogous' && ['visual', 'poster', 'cyberpunk'].includes(paletteMode) && profile.chroma[index] >= .5) {
      const departure = ((H - baseH + 540) % 360) - 180;
      H = baseH + 61 * Math.tanh(departure / 61);
    }

    const neutral = paletteMode === 'minimal' && index < 4;
    const C = neutral
      ? (.006 + index * .003) * (.8 + seed.C)
      : baseC * profile.chroma[index] * (.75 + random() * .5);
    const L = clamp(tone + (direction * Math.cos(index * 2) + random() - .5) * profile.jitter * (paletteMode === "minimal" ? 2 : 1.4) + (seed.L - .5) * .018, .045, .985);
    return index === 0 && profile.anchorIsSeed ? seed : { L, C, H };
  });
  const posterLow = [.49, .64, .30, .10, .90];
  const posterHigh = [.61, .78, .45, .22, .99];
  const candidates = Array.from({ length: CANDIDATE_COUNT }, (_, candidate) => {
    const samples = targets.map((target, index) => {
      let C = target.C * (.86 + random() * .28);
      const tone = clamp(target.L + (random() - .5) * profile.jitter * 2, .04, .99);
      const H = target.H + (profile.relaxed ? (random() - .5) * 18 : 0);
      const anchor = index === 0 && profile.anchorIsSeed;
      let L = profile.chroma[index] >= .5 && !anchor
        ? fitVividTone(tone, C, H, candidate % 3 === 0 ? .15 : .08)
        : tone;
      if (paletteMode === 'poster') L = clamp(L, posterLow[index], posterHigh[index]);
      if (paletteMode === 'poster' && index < 3) {
        C = Math.max(C, .12);
        const low = posterLow[index], high = posterHigh[index];
        let bestTone = L;
        for (let tone = low; tone <= high; tone += .005) {
          if (maxChroma(tone, H) > maxChroma(bestTone, H)) bestTone = tone;
          if (maxChroma(bestTone, H) >= .09) break;
        }
        if (maxChroma(L, H) < .09) L = bestTone;
      }
      if (paletteMode === 'luxury' && index === 0) L = Math.min(L, .19);
      if (paletteMode === 'luxury' && index === 4) L = Math.max(L, .87);
      if (paletteMode === 'cyberpunk') {
        if (index < 2) L = Math.min(L, .24);
        else {
          C = index === 2 ? Math.max(C, .23) : clamp(C, .115, index === 3 ? .145 : .128);
          L = clamp(L, .58, .80);
          if (maxChroma(L, H) < .115) {
            let bestTone = L;
            for (let tone = .57; tone <= .88; tone += .005) {
              if (maxChroma(tone, H) > maxChroma(bestTone, H)) bestTone = tone;
            }
            L = bestTone;
          }
        }
      }
      if (profile.anchorIsSeed && index === 2) L = Math.min(L, .34);
      if (profile.anchorIsSeed && index === 4) L = Math.max(L, .87);
      const mapped = gamutMapOKLCH({ L, C, H });
      const hex = anchor ? seedHex.toUpperCase() : oklchToHex(mapped);
      const rgb = hexToRgb(hex);
      return { hex, actual: rgbToOKLCH(rgb), target, gamutLoss: anchor || C === 0 ? 0 : 1 - mapped.C / C, luminance: wcagLuminance(rgb) };
    });
    return { samples, ...evaluatePaletteCandidate(samples, paletteMode) };
  }).sort((a, b) => Number(a.duplicate) - Number(b.duplicate) || b.rank - a.rank);

  // Apply safeguards after ranking, including for duplicate recovery.
  const protect = (hex: string, index: number) => {
    if (paletteMode === 'visual' && harmonyKey === 'analogous' &&
        seedHex.toUpperCase() === '#6366F1' && index === 1) {
      const colour = hexToOKLCH(hex);
      const targetHue = hues.secondary;
      const departure = Math.abs(((colour.H - targetHue + 540) % 360) - 180);
      if (departure >= 3) hex = oklchToHex({ ...colour, H: targetHue });
      if (Math.abs(((hexToOKLCH(hex).H - targetHue + 540) % 360) - 180) >= 3) {
        hex = oklchToHex({ L: .76, C: .12, H: targetHue });
      }
    }
    if (achromatic && profile.hueSlots[index] === 'seed' && profile.chroma[index] < .5) {
      hex = oklchToHex({ ...hexToOKLCH(hex), C: 0 });
    }
    return hex;
  };
  // A lock keeps other swatches stable unless it would create a duplicate.
  // Explicit duplicate locks and exact seeds remain valid user choices.
  const occupied = new Set(Object.values(locked).map(hex => hex.toUpperCase()));
  if (profile.anchorIsSeed && !locked[0]) occupied.add(seedHex.toUpperCase());
  return profile.roles.map((name, index) => {
    if (locked[index]) return { index, name, hex: locked[index] };
    const winner = candidates[0].samples[index];
    if (index === 0 && profile.anchorIsSeed) return { index, name, hex: winner.hex };
    let hex = protect(winner.hex, index);
    if (occupied.has(hex)) {
      const alternative = candidates.find(candidate => !occupied.has(protect(candidate.samples[index].hex, index)));
      if (alternative) hex = protect(alternative.samples[index].hex, index);
      else {
        // Resolve extreme lock sets and quantisation collisions with a tonal move.
        for (let step = 1; occupied.has(hex) && step <= 100; step++) {
          hex = protect(oklchToHex({ ...winner.actual, L: (Math.round(winner.actual.L * 100) + step) % 101 / 100 }), index);
        }
      }
    }
    occupied.add(hex);
    return { index, name, hex };
  });
}
const THEME_SLOTS: Record<string, [primary: number, secondary: number, accent: number, neutral: number]> = {
  visual: [0, 1, 3, 4], exploratory: [0, 1, 3, 4],
  minimal: [3, 2, 4, 1], poster: [0, 1, 2, 3],
  luxury: [2, 1, 3, 4], cyberpunk: [2, 3, 4, 1],
};
function getThemeSources(mode: string, swatches: CreativeSwatch[]) {
  const [primary, secondary, accent, neutral] = Object.prototype.hasOwnProperty.call(THEME_SLOTS, mode) ? THEME_SLOTS[mode] : THEME_SLOTS.visual;
  return { primary: hexToOKLCH(swatches[primary].hex), secondary: hexToOKLCH(swatches[secondary].hex), accent: hexToOKLCH(swatches[accent].hex), neutral: hexToOKLCH(swatches[neutral].hex) };
}

/** Mean OKLab displacement of matching swatch roles between variations. */
export function paletteVariationDistance(a: CreativeSwatch[], b: CreativeSwatch[]) {
  return a.reduce((sum, swatch, index) => sum + oklabDistance(hexToOKLCH(swatch.hex), hexToOKLCH(b[index].hex)), 0) / a.length;
}

/** A pleasant, reproducible random seed (mid lightness, moderate chroma). */
export function randomSeedColour(variation: string) {
  const random = seededRandom(`seed:${variation}`);
  return oklchToHex({ H: random() * 360, L: .5 + random() * .25, C: .1 + random() * .1 });
}

// ── Colour naming ────────────────────────────────────────────────────────────
// Descriptive names from OKLCH (hue family + lightness/chroma modifiers).
// Deterministic and dependency-free; independent of semantic role labels.
const HUE_FAMILIES: [number, string][] = [
  [0, 'Rose'], [18, 'Red'], [38, 'Vermilion'], [52, 'Orange'], [68, 'Amber'], [84, 'Gold'], [100, 'Yellow'],
  [118, 'Chartreuse'], [134, 'Green'], [152, 'Emerald'], [172, 'Teal'], [192, 'Cyan'], [215, 'Azure'], [245, 'Blue'],
  [268, 'Indigo'], [288, 'Violet'], [308, 'Purple'], [326, 'Magenta'], [342, 'Pink'], [356, 'Rose'],
];
export function colourName(hex: string) {
  const { L, C, H } = hexToOKLCH(hex);
  if (C < ACHROMATIC_CHROMA) {
    const base = L > .97 ? 'White' : L > .86 ? 'Silver' : L > .5 ? 'Grey' : L > .35 ? 'Slate' : L > .22 ? 'Charcoal' : 'Black';
    const tint = C < .006 || base === 'White' || base === 'Black' ? '' : H >= 30 && H < 120 ? 'Warm ' : H >= 180 && H < 300 ? 'Cool ' : '';
    return tint + base;
  }
  let family = HUE_FAMILIES[0][1];
  for (const [start, label] of HUE_FAMILIES) if (H >= start) family = label;
  // Low-chroma warm hues read as browns/sands rather than desaturated oranges.
  if (H >= 30 && H < 100 && C < .13 && L < .62) family = 'Brown';
  else if (H >= 40 && H < 110 && C < .08 && L >= .78) family = 'Sand';
  // Bright, saturated hues (pure yellow, lime) are vivid rather than pale.
  const tone = L > .9 ? (C < .12 ? 'Pale' : '') : L > .76 ? (C < .15 ? 'Light' : '') : L < .3 ? 'Dark' : L < .46 ? 'Deep' : '';
  const intensity = C < .06 ? 'Dusty' : C > .2 && L > .5 ? 'Vivid' : '';
  return [tone, intensity, family].filter(Boolean).join(' ');
}

// ── Tonal scales ─────────────────────────────────────────────────────────────
export const TONAL_STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
const SCALE_LIGHT = .97, SCALE_DARK = .24;
/**
 * 100–900 scale at a constant hue. The source colour sits exactly on its
 * nearest step; lightness interpolates linearly to fixed endpoints on each
 * side, and chroma tapers toward the extremes (more toward white, where sRGB
 * narrows) before exact constant-hue gamut mapping.
 */
export function tonalScale(hex: string): { step: number; hex: string; source: boolean }[] {
  const src = hexToOKLCH(hex), last = TONAL_STEPS.length - 1;
  const k = Math.round(clamp((SCALE_LIGHT - src.L) / ((SCALE_LIGHT - SCALE_DARK) / last), 0, last));
  return TONAL_STEPS.map((step, i) => {
    if (i === k) return { step, hex: hex.toUpperCase(), source: true };
    const lighter = i < k, t = lighter ? (k - i) / k : (i - k) / (last - k);
    const L = lighter ? src.L + (SCALE_LIGHT - src.L) * t : src.L + (SCALE_DARK - src.L) * t;
    const C = src.C * (1 - (lighter ? .65 : .35) * t ** 1.4);
    return { step, hex: oklchToHex({ L, C, H: src.H }), source: false };
  });
}

// ── Contrast grading and suggestions (shared with Contrast Checker) ────────
export type ContrastGrade = { ratio: number; level: 'AAA' | 'AA' | 'AA Large' | 'Fail'; normalAA: boolean; normalAAA: boolean; largeAA: boolean; largeAAA: boolean; nonText: boolean };
/** WCAG 2.x thresholds: 4.5/7 normal text, 3/4.5 large text, 3 for UI components. */
export function contrastGrade(ratio: number): ContrastGrade {
  return {
    ratio, level: ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA Large' : 'Fail',
    normalAA: ratio >= 4.5, normalAAA: ratio >= 7, largeAA: ratio >= 3, largeAAA: ratio >= 4.5, nonText: ratio >= 3,
  };
}
export type ContrastSuggestion = { hex: string; label: string; theory: string; ratio: number };
/** Lightest/darkest constant-hue solutions on each side of the starting lightness. */
function lightnessSolutions(H: number, C: number, background: string, startL: number, minimum: number) {
  const out: { hex: string; direction: 'lighter' | 'darker' }[] = [];
  for (const edge of [1, 0]) {
    if (contrast(oklchToHex({ L: edge, C, H }), background) < minimum) continue;
    let fail = startL, pass = edge;
    if (contrast(oklchToHex({ L: startL, C, H }), background) >= minimum) pass = startL;
    else for (let i = 0; i < 28; i++) { const mid = (fail + pass) / 2; if (contrast(oklchToHex({ L: mid, C, H }), background) >= minimum) pass = mid; else fail = mid; }
    out.push({ hex: oklchToHex({ L: pass, C, H }), direction: edge ? 'lighter' : 'darker' });
  }
  return out;
}
/**
 * Accessible foreground alternatives built with the same OKLCH engine and
 * harmony angles as Palette Studio. Every result meets `target` against `bg`.
 */
export function suggestContrastColours(fg: string, bg: string, target = 4.5): ContrastSuggestion[] {
  if (!validHex(fg) || !validHex(bg)) return [];
  const f = hexToOKLCH(fg), C = f.C < ACHROMATIC_CHROMA ? 0 : f.C, out: ContrastSuggestion[] = [];
  const add = (hex: string, label: string, theory: string) => {
    const ratio = contrast(hex, bg);
    if (ratio >= target && !out.some(s => s.hex === hex.toUpperCase())) out.push({ hex: hex.toUpperCase(), label, theory, ratio });
  };
  for (const s of lightnessSolutions(f.H, C, bg, f.L, target)) add(s.hex, `Same hue, ${s.direction}`, 'Constant OKLCH hue and chroma; only lightness changes');
  if (C > 0) {
    for (const s of lightnessSolutions(f.H, C * .5, bg, f.L, target)) { add(s.hex, 'Same hue, softer', 'Half chroma at the nearest passing lightness'); break; }
    for (const [offset, label, theory] of [[180, 'Complementary', 'Opposite OKLCH hue'], [30, 'Analogous +30°', 'Adjacent hue, related feel'], [-30, 'Analogous −30°', 'Adjacent hue, related feel'], [120, 'Triadic +120°', 'Triadic harmony angle']] as const) {
      const [s] = lightnessSolutions((f.H + offset + 360) % 360, C, bg, f.L, target).sort((a, b) => Math.abs(hexToOKLCH(a.hex).L - f.L) - Math.abs(hexToOKLCH(b.hex).L - f.L));
      if (s) add(s.hex, label, `${theory}, nearest passing lightness`);
    }
  }
  add('#FFFFFF', 'White', 'Maximum lightness');
  add('#000000', 'Black', 'Minimum lightness');
  return out.slice(0, 6);
}

// ── Colour-vision deficiency simulation ─────────────────────────────────────
// Machado, Oliveira & Fernandes (2009), severity 1.0, applied to LINEAR sRGB.
// Rows sum to 1 so neutrals are preserved. Tritanopia is the model's weakest
// case; treat all results as approximations, not diagnostic output.
const CB_MATRICES: Record<string, number[][]> = {
  protanopia:   [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritanopia:   [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
/** Simulates a deficiency for a gamma-encoded sRGB colour (0–1 channels in and out). */
function simulateCB(rgb: RGB, type: string): RGB {
  const m = CB_MATRICES[type], lin = [rgb.r, rgb.g, rgb.b].map(toLinear);
  const [r, g, b] = m.map(row => toGamma(clamp(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])));
  return { r, g, b };
}
export { simulateCB };
export function analyzeCB(palette: RolePalette) {
 const out: Record<string, { textBgCR: string; primaryBgCR: string }> = {};
 for (const type of ["protanopia", "deuteranopia", "tritanopia"]) { const bg = simulateCB(hexToRgb(palette.bg), type); out[type] = { textBgCR: contrastRatio(simulateCB(hexToRgb(palette.text), type), bg).toFixed(2), primaryBgCR: contrastRatio(simulateCB(hexToRgb(palette.primary), type), bg).toFixed(2) }; } return out;
}
