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

Run tests: `node --test src/agriculture/agriculture.test.mjs`
Harness: serve the repo root and open `harnesses/Agriculture.html`
(it imports this module directly; ES modules need http(s), not file://).
