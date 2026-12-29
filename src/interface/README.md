# Interface lane (Orin) — slice 1
Contract: v0.2 @ `8a91552328f6fa1735d5f31133b998bcceea21c1` (`contracts/v0.2/`).
Scope: `src/interface/` + `harnesses/Interface.html` only. Stateless module:
translates input to commands, owns no commands/systems/namespaces, never
mutates authoritative state. HUD shows pending until receipt resolves
(accepted/rejected), maps all 8 contract errorCodes to visible messages,
retry reuses the same command ID+payload, save/sync is never green while
held/conflict/pending/dirty/error, version mismatch fails visibly.

## Assumptions (contract silent — for Son to ratify)
- Command-type catalog proposed in `COMMAND_TYPES` (core.move,
  core.switchCharacter, agriculture.plant/water/harvest/buySeeds/sellWheat);
  payload schemas owned by Core/Agriculture.
- Subscribe event name assumed `"state"` (one event after commit).
- Gesture thresholds: tap ≤250ms/≤10px, drag ≥24px, pinch scale Δ>0.05.
- Accessibility/settings schema: reducedMotion, highContrast, textScale
  0.8–1.6, touchTargetPx 40–72 (default 48), sound.
- HUD item metadata (label/icon) local to Interface until content registry pins it.
- Manifest dependencies `{}` until Son pins Core version for integration.

## Tests
`node src/interface/interface.test.mjs` — 17/17 (receipt machine, same-ID
retry, gestures, keyboard clamp, settings, HUD/clock, save tones, version
gate, init/dispose unsubscribe). Harness: open `harnesses/Interface.html`
(mock ctx; no live save, no network).
