# Palette Engine parity

Production baseline: PR #106, merge commit `89ba4ac9c544352b980492ce50c0eb5fc47c3b6a`.
Reference: the actual dirty `fix/assets-deep-link` worktree at `f3ff51c32f437ef1c0e5e14328629c31b8c1a38b`, including its untracked engine, quality scorer, and generation pipeline.

| Feature | Local reference | PR #106 | Version 2 integration |
|---|---|---|---|
| Color math | Linear-sRGB OKLab matrices, 30-step chroma gamut search, WCAG contrast via Color.js | Shared production color helpers | Port the local helpers alongside the version 1 engine |
| Creative modes | Six profiles, four seeded hue narratives, 18 candidates, seven quality dimensions | Simpler bounded ranking across four modes | Use the local profiles, fitter, scorer, ranking, and duplicate recovery |
| Locks and variation | Exact locks, four-byte tokens, up to 12 retries | Existing editor locks and up to seven retries | Use the local rules on version 2 and preserve version 1 |
| Interface roles | Creative swatches drive light/dark brand, surface, text and semantic colors, with role repair | Independent editor variants | Generate both variants using the local pipeline and keep existing editor storage, role controls, exports and comparison |
| Runtime | Worker handles generation and snapshots | Synchronous shared reducer | Reuse the existing worker client for reroll search. The same builder handles initialization, both themes, edits and worker fallback |
| Accessibility | Local pair checks and Machado simulation | Production role checks and Brettel simulation | Render the local metrics in the existing tabs. Keep Brettel for the protected semantic distance check |
| Preview | Local illustrative showcase | Existing single-theme and side-by-side Preview | Retain the existing Preview and administrator flag and feed it the new role variants |

## Compatibility

The mood recipe's explicit version controls generation. Fresh drafts use version 2. Existing production version 1 drafts and shared editor/mood recipes retain their engine, swatches, stored theme variants, and locks. The existing variation disclosure lets users explicitly upgrade an old recipe. Upgrade preserves locks, seed, mode and variation and records one undo step. The standalone local share recipe is recognized and imported on version 2, including its dark theme and both lock sets. Version 2 sharing uses the existing separate editor and mood parameters and persists the engine version with the mood.

## Protected behavior

- Unlocked Visual Analogous Companion for `#6366F1` stays within 3° of the existing 307.1° target. If the winning hue misses, correct that swatch after ranking and keep its lightness and chroma where the gamut allows.
- Muted seed slots in achromatic palettes render at zero chroma. Neutral interface roles derived from achromatic seeds also remain neutral. Creative-role mapping and contrast repair can carry these changes to dependent roles.
- Measure success/error separation with production's Brettel deuteranopia simulation. Keep the local status colors when the distance exceeds 0.12. Otherwise try replacing one foreground, then a foreground/background pair, then both tested production pairs. Check both status contrast ratios. Conflicting explicit status locks retain their exact values and the existing diagnostics report the conflict.

## Verification matrix

The checked-in fixture records the original local output for six modes × five harmonies × three seeds, plus eight named cases. It covers both interface themes, a second pass with the Punch/index 2 and interface accent locks, and reroll selection. The Vitest parity test checks exact local outputs outside the documented safeguards and checks deterministic generation and worker equality. The fixture stores original HEX values and a separate checksum covering the reviewed version 2 outputs, including the protected deviations.

Run `pnpm exec vitest run src/app/lib/palette/local/parity.test.ts` from the repository root.

- Five swatches match exactly in 59 of 90 cases. The remaining cases change only protected swatches.
- 118 of 180 unlocked theme comparisons change only status roles. Other theme differences follow the protected swatch or neutral-role adjustments.
- 82 of 90 locked rerolls select the identical variation. When a protected swatch moves, the reroll distance ranking can change.
- All verified lock values match. Minimum generated Brettel status distance across the matrix and named cases, including the lock pass, was 0.15277.

| Named case | Local swatches | Version 2 swatches | ΔOK by position |
|---|---|---|---|
| visual / analogous / #6366F1 | #6366F1 #B5BFFF #002535 #0057B2 #E3E4F3 | #6366F1 #D3B5F2 #002535 #0057B2 #E3E4F3 | 0.0000 0.0461 0.0000 0.0000 0.0000 |
| visual / triadic / #808080 | #808080 #CE9FAC #031507 #A15A21 #EEF6F9 | #808080 #CE9FAC #101010 #A15A21 #F4F4F4 | 0.0000 0.0000 0.0392 0.0000 0.0095 |
| exploratory / triadic / #19884F | #19884F #AAC9A9 #372717 #476001 #E2EDE8 | #19884F #AAC9A9 #372717 #476001 #E2EDE8 | 0.0000 0.0000 0.0000 0.0000 0.0000 |
| poster / triadic / #6366F1 | #4D51BA #00A990 #005D41 #030305 #E6E6EA | #4D51BA #00A990 #005D41 #030305 #E6E6EA | 0.0000 0.0000 0.0000 0.0000 0.0000 |
| cyberpunk / splitComplementary / #FF006E | #010101 #1E1A1C #A48DFF #DA733F #A85C9B | #010101 #1E1A1C #A48DFF #DA733F #A85C9B | 0.0000 0.0000 0.0000 0.0000 0.0000 |
| minimal / complementary / #A35C39 | #F1ECEA #DBD4D4 #999298 #2E2522 #807A49 | #F1ECEA #DBD4D4 #999298 #2E2522 #807A49 | 0.0000 0.0000 0.0000 0.0000 0.0000 |
| luxury / tetradic / #E5D3B3 | #050404 #403229 #7A5A70 #9E9E95 #DCDBD7 | #050404 #403229 #7A5A70 #9E9E95 #DCDBD7 | 0.0000 0.0000 0.0000 0.0000 0.0000 |
| poster / analogous / #156D80 | #007F96 #8297FF #ABCDEF #0C0F11 #E7E9EA | #007F96 #8297FF #ABCDEF #0C0F11 #E7E9EA | 0.0000 0.0000 0.0000 0.0000 0.0000 |

Reference source digests (SHA-256)

- `src/app/lib/palette-engine.ts` · `1b0205dbd1e8a690b2902786e8dd8ce23d95b94ff9695c82525e3d70aeac5010`
- `src/app/lib/palette-quality.ts` · `649ab8cf54ce1816e07f5109683926f935d9944c608e75bbccc6fe87340b047e`
- `src/app/lib/palette-generation.ts` · `640d9416f0d24f6c74547d216c7955201e55c2faf3c349e350a2c37622325b4d`
