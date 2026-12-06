import { derivePalette as legacyRoles } from '../../palette-engine';
import { okDistance } from '../contrast';
import { contrastRatio, hexToRgb, rgbToHex } from '../color';
import { simulateCB } from '../simulation';
import type { RolePalette } from './engine';

export function statusDistance(roles: RolePalette) {
  const simulate = (hex: string) => rgbToHex(simulateCB(hexToRgb(hex), 'deuteranopia'));
  return okDistance(simulate(roles.success), simulate(roles.error));
}

/** Keep the local status recipe when it satisfies the existing accessibility contract. */
export function preserveStatusSeparation(
  roles: RolePalette, seed: string, dark: boolean, harmony: string, locks: RolePalette, variation: string,
) {
  if (statusDistance(roles) > .12) return roles;
  const safe = legacyRoles(seed, dark, harmony, locks, variation);
  const passes = (candidate: RolePalette) => statusDistance(candidate) > .12 &&
    ['success', 'error'].every(key => contrastRatio(hexToRgb(candidate[key]), hexToRgb(candidate[key + 'Bg'])) >= 4.5);

  // Prefer a single foreground substitution. Preserve explicit locks even
  // when the locked combination makes the accessibility target impossible.
  for (const key of ['error', 'success']) {
    const candidate = { ...roles, [key]: safe[key] };
    if (!locks[key] && passes(candidate)) return candidate;
  }
  for (const key of ['error', 'success']) {
    const bg = key + 'Bg';
    const candidate = { ...roles, [key]: safe[key], [bg]: safe[bg] };
    if (!locks[key] && !locks[bg] && passes(candidate)) return candidate;
  }
  const { success, successBg, error, errorBg } = safe;
  const fallback = { ...roles, success, successBg, error, errorBg };
  return passes(fallback) ? fallback : roles;
}
