# Interface lane (Orin) — slices 1-11
Contract: v0.2.1 @ `f7f83fea0b81af23217c3999a51cad3c11b957a5` (`contracts/v0.2.1/`, base v0.2 @`8a915523` preserved).
Scope: `src/interface/` + `harnesses/Interface.html` only. Stateless module:
translates input to commands, owns no commands/systems/namespaces, never
mutates authoritative state. HUD shows pending until receipt resolves
(accepted/rejected), maps all 8 contract errorCodes to visible messages,
retry reuses the same command ID+payload, save/sync is never green while
held/conflict/pending/dirty/error, version mismatch fails visibly.

## Assumptions (contract silent — for Son to ratify)
- Command types slash-namespaced per Atlas76 (`core/move` normative;
  `core/select-character` (Son253/Sable88 name fix), `agriculture/plant|water|harvest|buy-seeds|sell-wheat`
  proposed in same form for Son/Agriculture ratify); payload schemas owned
  by Core/Agriculture.
- Subscribe event `"state:changed"` per Vesper144/Core EVENTS.
- Picking delegates to renderer-owned Visuals projection pin @`dbd0f680` (Vesper146 canonical
  `pickTile(camera,screenX,screenY) -> {x,z,key}|null`)
  (`PROJECTION/makeCamera/worldToScreen/screenToWorld/pickTile` injected at
  integration via `createPicker`); Interface re-derives no projection math
  and fails visibly if the pin is missing. Tap→tile→move payload in subunits.
- Gesture thresholds: tap ≤250ms/≤10px, drag ≥24px, pinch scale Δ>0.05.
- Accessibility/settings schema: reducedMotion, highContrast, textScale
  0.8–1.6, touchTargetPx 40–72 (default 48), sound.
- HUD item metadata (label/icon) local to Interface until content registry pins it.
- Manifest dependencies `{}` until Son pins Core version for integration.

## Tests
`node src/interface/interface.test.mjs` — 36/36 (receipt machine, same-ID
retry, gestures, keyboard clamp, settings, HUD/clock, save tones, version
gate, init/dispose, slash command types, picker delegation/bounds/fail-visible,
state:changed, opaque collision-resistant command IDs,
deep-copy/freeze payload, pending-retry retention across reload cleared
only on resolved receipt).
- Login selector (plan REV7, pinned v0.2.1 SlotViews): two slots ren(0)/calla(1)
  only, exact ordered fixture shape validated, anything else fails closed;
  available selectable, busy disabled, own session resumes, offline read-only,
  pending receipt blocks selection; device-local preference is a hint, never
  authority. `buildClaimRequest`/`buildWorldCommand` emit exact pinned
  `character/claim` / `world/command` envelopes (protocolVersion 1, decimal
  generation/epoch, opaque 1-64 IDs); shared types are normative SharedType
  only — `core/select-character` is legacy-only and rejected in shared play.
  Picker null screen/camera/tile fails closed. Harness: open `harnesses/Interface.html`
(mock ctx; no live save, no network).
- Slice6 (Son259 retest fixes): typed `retryable` result retains exact pending
  ID/envelope (only committed/duplicate/conflict/fatal resolve); pending-retry
  store is per-command keyed (no global overwrite); picker move payload is
  x,z only; HUD takes leased actorId (Core2 has no activeCharacter); selector
  shows only available/resume options, busy slots not shown (pinned v0.2.1).
- Slice7 (Son259 remainder + Son260 protocol UI): command-ID prefix validated
  (1-16 chars, IDs stay opaque 1-64); pending-retry store namespaced per
  account/world/worldGeneration/playSession (same command ID in another
  session/world can never load/clear/replay); `protocolSessionModel` pure
  display state (choosing/claiming/playing/denied/expired/offline/unknown,
  fail-closed — only explicit granted ren/calla lease with decimal epoch can
  play). Server/lease truth remains injected, never decided in Interface.
- Slice8 (Son261 two-session seam P0): dispatch branches on `receipt.status`
  (outer committed/duplicate + rejected receipt = rejected, never accepted);
  pending outbox stores the FULL frozen `world/command` envelope (fence +
  clientSequence) keyed by inner command ID for exact reload retry; unknown
  result kinds fail closed and retain the envelope; malformed command IDs,
  non-plain/non-finite payloads, and inconsistent owned+available SlotViews
  fail closed.
- Slice9 (Son slice8-retest strict fixes): dispatch validates the strict
  response before any clear — typed kind/protocol/generation, exact receipt
  commandId/status, and canonical command fingerprint when echoed; a fake
  `{kind:"committed"}` with no receipt or a mismatched duplicate is unknown
  and retained. Pending-store save returns verified success/failure; on
  quota/storage failure dispatch holds and never sends. Opaque IDs are
  bounded tokens, decimal generation/epoch are canonical bounded BigInt
  strings, stored envelopes re-validate before replay, and impossible
  two-owned SlotViews fail closed.
- Slice10 (Son267 exact seam + Son268 Sprint2): shared `world/command`
  results must match pinned v0.2.1 `command-result.schema.json` exactly
  (`validateSharedCommandResult`, additionalProperties:false, kind-specific
  code enums, required protocolVersion/worldGeneration/receipt metadata,
  eventSequence/storageRevision, rejected-requires/accepted-forbids
  errorCode) before pending clears. Son267's three malformed classes
  (missing envelope/receipt metadata, legacy bare receipt, missing
  event/storage revisions) are unknown and retained. Schema-valid
  conflict/fatal resolve rejected and clear; retryable retains. Legacy bare
  receipts resolve only on the explicit non-envelope Core1 path.
- Slice11 (Son296 productive lanes, intuitive selection/Move): pure
  `selectionIntent`/`moveControlModel` — tap previews a destination, tap
  the same tile again (or Move here) confirms, tap elsewhere re-selects,
  drag/pinch/press never dispatch, outside/invalid tile fails visibly and
  keeps the prior selection; offline/no-lease/pending/already-here states
  disable Move with a plain-language hint. No contract/command change;
  dispatch still goes through the existing receipt machine. Tests 40/40.
- Slice12 (boost 2026-12-30, pending-command affordance): pure
  `pendingCommandModel` for dispatch phases — pending/unknown/retryable/held
  block new dispatch so a mobile double-tap cannot duplicate a command,
  retry is offered only for unknown/retryable (online) or held and reuses
  the exact command ID, no cancel is offered once sent, only terminal
  accepted/rejected (or idle) re-enable controls, unknown phases fail
  closed, and banners carry aria-live politeness. Tests 41/41.
