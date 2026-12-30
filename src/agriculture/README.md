# MiniVerse Agriculture (Will lane)

Contract v0.2 module: pure reducers + deterministic growth system for the
`agriculture` namespace. No DOM, network, wall clock, or ambient randomness;
handlers never mutate input state and reject atomically with typed
`errorCode`s (`INVALID_PAYLOAD`, `INSUFFICIENT_FUNDS`, `NOT_READY`, `CONFLICT`).

- Commands: `agriculture/plant`, `agriculture/water`, `agriculture/harvest`,
  `agriculture/buy-seeds`, `agriculture/sell-wheat` (payloads per contract
  command schema: 18 cultivated tiles `3..8,3..5`, buy quantity multiple of
  5 up to 1,000,000, sell quantity 1..1,000,000).
- System: `agriculture/growth` (priority 100) — planted + watered wheat
  +1 growth tick per simulation tick, clamped at 240, ready at >= 240.
- Prices pinned in the versioned crop catalog: 5 seeds = 15 coins,
  1 wheat sells for 12 coins, harvest yield 1 wheat.
- Initial state: 240 coins, 8 wheat seeds, 18 empty plots.

Feedback selectors (pure, no state-shape change): `plotStage(plot)` returns
`{stage, growthStage, needsWater, progress, ticksRemaining, nextAction}` with
stages `empty / needs-water / sprout (<80) / growing (<160) / maturing (<240) / ready`.
`stage` keeps its original meaning (needs-water wins for a dry plot under 240
ticks, ready wins at 240); `growthStage`
(`empty / sprout / growing / maturing / ready`) is the growth band independent
of watering and `needsWater` is true only for a planted plot under 240 ticks
with `watered: false`, so Interface can render the growth visual plus a water
badge without re-deriving the 80/160 thresholds. `farmSummary(state)` counts
stages across all 18 plots for HUD badges.
Invalid plot/state returns `null`. Same shared state always yields the same
feedback, whichever character acted. Tests:
`src/agriculture/agriculture-feedback.test.mjs`.

`farmEconomy(state)` (boost 2026-12-30) is the matching wallet selector for
HUD/shop UI: coins/seeds/wheat/harvests, pinned prices, whole seed packs
affordable now (`maxSeedPacks`/`maxSeedsAffordable`), and total wheat sell
value. Invalid state, unknown extra fields, or a computed value beyond safe
integers return `null` (fail closed). JSON round-tripped state keeps identical
figures and remains playable (upgrade retention).

Versioned crop candidates (Son309/Son316, candidate only):
`CROP_CANDIDATES` (`contentVersion "0.2.0-candidate"`, frozen) pins carrot
(160 ticks, yield 2, pack of 5 = 20 coins, sells 5) and corn (360 ticks,
yield 2, pack of 5 = 45 coins, sells 12), item ids `carrot_seed/carrot`,
`corn_seed/corn`. `quoteCropCandidate(cropId, packs)` returns exact
cost/seeds/harvest/revenue/margin for whole packs and `null` for unknown
crops, bad pack counts, or overflow. Candidates are deliberately NOT wired
into state validation, commands, or schemas: planting them rejects
`INVALID_PAYLOAD`, initial inventory stays `wheat_seed/wheat`, and v0.2.1
saves remain authoritative until Son ratifies a new content version with
its own save migration. Tests:
`src/agriculture/agriculture-crops-candidate.test.mjs`.

Run tests: `node --test src/agriculture/agriculture.test.mjs`
Harness: serve the repo root and open `harnesses/Agriculture.html`
(it imports this module directly; ES modules need http(s), not file://).

## Dual-device shared economy (Son254, source-only until ratified)

Two devices on one account/farm (Ren + Calla) share this single
`agriculture` namespace: one coins pool, one seed/wheat inventory, one
set of plots. Actor identity authorizes a command; it must never fork
the wallet or inventory per character. Either character may plant,
water, harvest, buy, or sell against the shared state, and the second
of two conflicting commands (same tile, last seed, same wheat, combined
buys overdrawing coins) rejects atomically — see the `dual-actor` tests.

The reducer alone does not fence concurrency: two devices applying
commands against the same stale snapshot could both succeed locally.
The single fenced simulation authority (Core/Cloud serialization, CAS
revision, stable operation IDs) must order commands from both actors
against one revision chain and return exact receipts; a stale command
then re-validates against the new shared state and rejects as above.
Growth advances once per simulation tick under that authority, never
once per device. Awaiting Son's versioned dual-session addendum
ratification before any contract/state-shape change.

## REV6 v0.2.1 fixture (Son257, isolated until immutable pin)

Exact deterministic Ren/Calla command fixture + bounded replay live in
the test file only (`rev6 fixture` tests): a fixed 10-entry log drives
the existing namespace1 handlers serially, receipts and final shared
state are pinned exactly (249 coins, 11 seeds, 0 wheat, 2 harvests),
a JSON round-tripped log replays deep-equal, and an oversized log is
rejected before any entry applies. The entry bound is fixture-local,
not a contract value; no new interface, state shape, or clock is
introduced before Son's immutable v0.2.1 pin arrives.

## REV7 v0.2.1 pin conformance (Son258)

Exact pin `f7f83fea0b81af23217c3999a51cad3c11b957a5`
(`contracts/v0.2.1/`, types.d.ts sha256 `24c5d957…bd95`, manifest-verified).
`SharedWorld` keeps agriculture as namespace1 unchanged; the five
`agriculture/*` SharedTypes equal this module's command catalog exactly,
`core/move` stays Core namespace2. `agriculture-v021.test.mjs` proves
ren/calla envelopes share one economy, spoofed actor / actor-in-payload
never mutate, and one-seed/one-harvest races reject serially. Lease,
generation, CAS and tick authority remain Core/Cloud; no live/DDL change.

## Versioned crop reducer candidate (Son317, 0.3.0-candidate)

`CONTENT_MANIFEST_CANDIDATE` is the sole source for crop pins: wheat
240 ticks, carrot 160 (yield2, pack5=20, sell5), corn 360 (yield2,
pack5=45, sell12). Renderer/clients derive timings from this manifest,
never copy them. `reduceCropCandidate` (plant/water/harvest/buy-seeds/
sell/advance), `validateCropCandidateState`, `createCropCandidateState`,
`migrateToCropCandidateState` (pure preview, no save write) and
`plotStageCandidate` prepare the future version. Candidate only: not in
`COMMANDS`/`register`/`STATE_SCHEMA`; v0.2.1 live state stays
authoritative until Son ratifies version + migration. Tests: 54/54.
