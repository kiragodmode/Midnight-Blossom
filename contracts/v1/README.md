# MiniVerse — Operation Genesis | Module contract v0.1
Status: implementation baseline for six isolated development lanes. Agriculture 0.0.1 is the current playable baseline; the existing public Pages URL is https://kiragodmode.github.io/Midnight-Blossom/. Production main remains unchanged until an integrated release passes verification.

## Canonical starting point
Commit 4eb2cce8833e10c18e352bc98e8746f1505ddf68; index.html 22,898 bytes; SHA-256 0c865b2f280337bb01eaecc15c9a43be6718dba3bdcb004e563b30922c2188b0.
Dependency-free 2D isometric canvas, 12x12 tile grid, 18 cultivated plots, Ren and Calla placeholders, plant/water/harvest/sell, local saves. Keep this version playable; do not rebuild from scratch or require a new engine.

## Shared source layout
- src/core/ — world, coordinate transforms, clock, reducer registry and command bus. Atlas.
- src/visuals/ — canvas renderer and asset manifest. Vesper.
- src/agriculture/ — crop, economy and inventory reducers; later animals and machinery. Will.
- src/cloud/ — storage adapter, offline persistence, migration and future cloud sync. Son of Anton.
- src/interface/ — HUD, controls, inventory and accessibility. Orin.
- tests/ — shared fixtures, conformance, integration and independent QA. Sable.
- harnesses/Core.html, Visuals.html, Agriculture.html, Cloud.html, Interface.html, Testing.html: locally playable/testable development harnesses. They load source modules and mocks, never become the production app by concatenation.
- build output: one index.html with a single composed engine, plus all necessary assets. Standalone HTML export must work without network or external module requests.

## Contract API (ES modules; apiVersion = "0.1")
Each runtime module exports manifest = Object.freeze({ id, apiVersion: "0.1", dependencies: [] }) and a createModule(ctx) returning { init(), update(dtTicks, snapshot), dispose() }. Init/dispose idempotent. Core controls the only simulation clock; UI/visual modules never maintain a parallel simulation or directly mutate state.
Context interface:
- getState(): deep-readonly clone of validated GameState; no caller mutation.
- dispatch(command): {ok:boolean, revision:number, error?:string}; serialize in deterministic order. command={id:string,type:string,payload:object,expectedRevision:number}. Duplicate id returns original receipt; stale revision rejected; no side effects on invalid/stale command.
- registerReducer(type, reducer): core only accepts named module reducers before init; reducer(previousState,payload) returns validated next state or error; no DOM, network, random time or mutation.
- subscribe(event,fn): returns unsubscribe; events "state:changed", "command:rejected", "save:status"; emit after successful commit. Visuals/HUD read snapshot and dispatch typed commands.
- Fixed simulation tick: integer tick; core sets tick interval and documents conversion from v1 elapsed seconds. Render interpolation uses read-only snapshot; pause/resume does not simulate unbounded backlog.

## Canonical save and migration
Legacy key miniverse.agriculture.save.v1 and fields {version:1,cash,seeds,wheat,harvests,tick,character,plots:{"x,y":{crop,water,growth}},positions:{Ren:{x,y},Calla:{x,y}}}. Preserve existing local saves byte-for-byte as backup; do not overwrite legacy key.
Normalized schema v2 (proposed implementation, written only after migration test succeeds):
{schemaVersion:2, worldId:string, revision:integer, tick:integer, seed:integer, activeCharacter:"Ren"|"Calla", positions:{Ren:{x:number,z:number},Calla:{x:number,z:number}}, plots:{[tileId]:{x:integer,z:integer,cropId:string|null,watered:boolean,growth:number}}, inventory:{wheatSeed:integer,wheat:integer}, economy:{coins:integer}, statistics:{harvests:integer}, entities:{}, settings:{}}
Coordinate conversion: legacy x,y -> x,z; stable tile ID "x,z". Preserve all legacy values; document deterministic time conversion and backup/restore. No arbitrary claims about real-time multiplayer or cloud persistence before verification.
First commands: core/select-character {character}, core/move {x,z}, agriculture/plant {tileId,cropId}, agriculture/water {tileId}, agriculture/harvest {tileId}, agriculture/buy-seeds {quantity}, agriculture/sell-wheat {quantity}. Validate tile bounds, inventory/coin balance, growth eligibility, finite numerics and idempotency. Keep baseline price ratios and behaviors until an approved gameplay change.
Cloud interface: load(worldId), save(snapshot,expectedRevision), exportBackup(worldId), restoreBackup(validatedBackup); use mock/local adapter first; save only validated schema, write revision atomically, offline retry without duplicate mutations. A world has one authoritative save home. Additional storage projects are separate capacity options, not competing replicas. No secret keys or real private assets in public source. Live auth, migrations, cloud writes, spending, signing and production deployment require their normal approval boundaries.

## Integration and release gate
Independent branches from exact shared contract commit; no cross-lane edits without coordination. Each lane supplies source module, standalone harness (or reproducible test harness), test fixtures, exact commit SHA, and limitations. Sable checks clean boot, desktop/mobile layout, command replay and stale revision, harvest/economy, save migration and reload, offline/no network, performance measured and errors. Son integrates on disposable integration branch, preserves rollback and current public Main until acceptance. Experimental after verified integration, Beta after QA, Stable after milestone owner acceptance. Display build version, changelog and known issues. APK/EXE later.
