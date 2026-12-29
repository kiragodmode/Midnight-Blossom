# MiniVerse Testing lane — P0 acceptance pack

Owner: Sable (Testing lane). Contract basis: v0.2 commit
`8a91552328f6fa1735d5f31133b998bcceea21c1` (`contracts/v0.2/`).
Approved scope: `tests/**` + `harnesses/Testing.html` on branch
`miniverse/sable-testing`. No merge, deployment, or edits outside that scope.

## Run

```sh
node tests/test-p0-acceptance.mjs
```

Browser harness: serve the repo root over HTTP and open
`harnesses/Testing.html` (ES modules do not load from `file://`).

Existing contract tests (on the contract commit) must also pass:

```sh
node contracts/v0.2/tests/test-contract.mjs
python3 contracts/v0.2/tests/test-schemas.py   # needs python jsonschema
```

## What is covered

- Deterministic replay hash equality at 30/60/120 FPS after the same tick,
  growth ready exactly at 240 watered ticks, integer movement vectors.
- Idempotency: duplicate purchase/harvest return the exact stored receipt
  and apply once; same ID with a different payload is `COMMAND_ID_REUSE`;
  stale `expectedCommandRevision` is `STALE_REVISION` with no state change;
  rejected commands roll back fully; FIFO queue applies at tick start.
- Migration: exact populated-v1 fixture, legacy raw bytes preserved and
  backed up, interrupted and quota transaction failures commit nothing
  (fail-closed) and retry succeeds, re-migration is idempotent via marker,
  invalid/future legacy data is rejected and never treated as missing.
- Registry/lifecycle: topology stable across 100 seeded permutations,
  duplicate registration and namespace violations fail boot, init failure
  rolls back initialized modules in reverse order, dispose cleanup
  continues when a module throws.
- Coexistence: CAS storage writes increment `storageRevision` once and
  reject stale writers, fencing-lease epochs reject the previous writer,
  and an old client is refused writes to a newer schema
  (`INCOMPATIBLE_VERSION`).

## What this does not prove

`tests/reference-model.mjs` is a contract/reference model, not the
integrated runtime. This branch base predates `contracts/v0.2`, so the
normative reference functions are reproduced there with provenance; after
rebasing onto the contract commit they should be replaced by imports from
`../contracts/v0.2/schema.mjs` and the suite re-run unchanged.

Still required before major integration (contract §5 P0): the same cases
against the actual Core/Agriculture/Cloud implementation, real IndexedDB
interrupted/quota behaviour in a browser, owner-only RLS verification, and
old/new build coexistence with a real v1 save. Unknown results are not green.
