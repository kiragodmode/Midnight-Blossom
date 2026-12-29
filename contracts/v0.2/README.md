# MiniVerse — Module Contract v0.2 (ratified implementation baseline)

This contract supersedes v0.1 for new work only. Preserve the existing playable
Agriculture 0.0.3 Experimental login hotfix and every v1 save (0.0.2 is the preceding cloud integration). No live schema migration,
deployment or change to authentication is authorized by this contract. Use the
pinned 0.0.1 baseline and 0.0.2 cloud integration as separate immutable references.
The schemas, typedefs, reference functions and fixtures in this directory are
normative. Production adoption requires the acceptance gates below.

## 1. Six lanes; one engine
Core owns execution, registry, tick, authoritative state and commit ordering.
Agriculture owns pure reducers and its namespace. Visuals reads immutable
snapshots and owns rendering only; Interface translates input to commands;
Cloud owns persistence and synchronization only; Testing independently verifies
every boundary. Harnesses remain independent but load actual shared source.
No lane directly changes another namespace or production main.

A module exports `manifest={id,version,apiVersion:"0.2",dependencies,
stateNamespace?}`, `register(registry)`, async `init(context)`, async
`dispose()`. A manifest dependency map pins the exact compatible module version;
no ranges in the first integrated build. Only Core calls lifecycle methods.
Discover -> validate IDs, API versions, dependencies -> stable topological order
(lexicographic ID tie-break) -> register -> freeze registry -> hydrate and
validate save -> init in topo order -> start simulation. Unknown/missing/cyclic
dependencies or duplicate command, system, namespace, migration, renderer or
module IDs fail boot without mutation. Dispose initialized modules in reverse
order; run cleanup even if one module throws; init failure rolls back startup.
Rendering starts only after successful hydration/init. Reinit/dispose must not
leak subscriptions, listeners, timers or assets.

Registry APIs: registerCommand(type, schema, handler), registerSystem(id,
priority, step), registerStateSchema(namespace, schema, version),
registerMigration(namespace, fromVersion, toVersion, migrate),
registerRenderer(id, draw). Modules may register only their own namespaced
IDs. Schema/version ownership unique. A registry is immutable after boot.
Commands and systems are pure; no network, DOM, wall clock, ambient randomness,
or direct external state mutation. Core passes owned state and read-only inputs,
validates results, and atomically commits. Systems run priority ascending, then
ID lexicographically. Render callbacks receive previous/current immutable
snapshots and interpolation alpha; no authoritative updates. Context provides
getSnapshot(), dispatch(), subscribe() (returns unsubscribe), and read-only
content registry. Use structural sharing/selectors; do not clone the complete
world every frame. Publish one state event after a commit.

## 2. Deterministic simulation
20 ticks/sec, 50 ms/tick, tick >=0 integer. Apply queued commands in FIFO Core
sequence order at the beginning of each tick (sequence assigned by Core,
never by a caller), then run registered deterministic systems. Time and
growth use integer ticks. Wheat grows only when planted and watered; increments
one per simulation tick, clamp at 240; ready exactly at >=240; harvest clears
crop/water/growth and adds one wheat and harvest count. Prices preserve original
5 seeds for 15 integer coins, one wheat sells for 12. Reject negative balance,
inventory, invalid tile, non-integer amounts, insufficient inventory/funds.
Farm initial 12x12 tiles; tile keys "x,z" (integer tile indexes); position uses
1000 integer subunits per tile. Ren/Calla move 135 subunits per tick on a
straight segment toward a target; reference algorithm uses exact integer
square root of squared distance and nearest integer division (ties away from
zero), snap if distance <=135, clamp to [0,12000] map bounds. No float math in
authoritative movement. Camera and interpolation may use float. New target
is explicit command; no asynchronous UI movement update. PRNG xorshift32
(schema.mjs), nonzero state, uint32 state persisted, seeded world migration
deterministically; never consume from renderer. Baseline day display: 08:00
on tick 0, one world minute every 5 ticks. Fixed tick budget while visible;
render 30–60 FPS independently. At most 5 ticks/frame, discard excess real-time
backlog; hidden/background progression disabled, reset accumulator when
visibility changes. Compare replay after same simulation tick, not wall time.

## 3. Protocol/receipts
Command and receipt JSON schemas specify fields and bounds. Commands: unique
opaque ID, worldId, actorId, type, payload; optional expectedCommandRevision.
Only Core assigns sequence, appliedTick and ordering. On each dispatch resolve
promise when applied/rejected (not when merely queued). Before revision
checking, look up durable receipt by world+command ID and canonical command
fingerprint (all input fields with sorted object keys, JSON primitives;
no NaN, Infinity, undefined). Same ID+fingerprint returns exact receipt,
even when stale; differing fingerprint rejects COMMAND_ID_REUSE without
altering original receipt. Missing expected revision is allowed only for
single-writer local commands, all remote storage writes CAS. New accepted
command increments commandRevision by one; rejection doesn't change state
or increment revision, but persist its receipt. Simulation tick advances
independently; storageRevision is the persistence CAS revision and increases
only after confirmed storage writes. Each reducer must be atomic, pure and
validate data. Durable command receipts + pending operations + state commit
in one IndexedDB readwrite transaction, or no commit. Keep receipt IDs until
a verified compacted log/receipt checkpoint still proves idempotency; no
unbounded replay/eviction by age alone. SQLite/server authority later.

Standard errors: INVALID_PAYLOAD, UNAUTHORIZED, INSUFFICIENT_FUNDS, NOT_READY,
STALE_REVISION, CONFLICT, INCOMPATIBLE_VERSION, COMMAND_ID_REUSE.
Command schema includes world identity; local author is signed-in user or
local offline session, not trust for competitive/multiplayer economies.
Use same payload for retry, no duplicate operation under new ID.

## 4. Versioned storage; migration acceptance before v2 activation
Live 0.0.2/0.0.3 stores exact validated v1 snapshots under a private owner row and
account-scoped local cache. Keep the original v1 key and bytes intact. v2
envelope defined in schemas/world-v2.schema.json. Separate app release,
apiVersion, schemaVersion, simulationVersion, contentVersion, and each
namespace version. Use strict typed validation at all boundaries. v1 reader:
recognize original shape, reject invalid/non-finite values, parse validated
raw backup without modifying it. Missing save may create new world only
on explicit owner action; invalid or unsupported data is never treated as
missing. Back up raw v1 bytes (UTF-8), content SHA-256 and source key; v2
snapshot, raw backup reference, migration marker, command receipt log and
metadata committed transactionally in IndexedDB. Marker keyed exact legacy
hash/world/version; repeated migration returns previously committed result.
No old key overwrite or delete. New browser origin requires explicit export /
import, not a guessed old save.

Exact conversion: tick=floor(v1.tick*20), growthTicks=min(240,floor(growth*20)),
x=round(v1.x*1000), z=round(v1.y*1000) (legacy nonnegative; .5 rounds upward).
Tile key x,y -> x,z (same string, semantic y renamed z); inventory IDs
wheat_seed and wheat; cash -> coins, harvests unchanged; positions and active
character preserved. Missing movement target becomes empty map (legacy did
not persist it). Seed 1 for deterministic migrated worlds; existing content
version "0.1.0". commandRevision=0 (no persisted legacy command history);
storageRevision=0 for initial local candidate; actual source storage revision
retained in migration metadata, never reset server CAS. v2 only after
migration accepts interrupted writes, quota failure, invalid/unsupported
versions, reload idempotency, populated v1 roundtrip, and nonnegative integer
constraints; fixture tests aren't proof of actual browser migration.
Rounding may lose <1/20 sec of tick/growth and <=0.0005 tile coordinate.
Keep exact original v1 string for all recovery.

One authoritative writer per world across browser tabs: acquire exclusive
Web Lock keyed account+world when available; if unavailable, use a
transactional IDB lease with fencing epoch (monotonic fencing, stale owner
must fail the transaction). No unguarded second writer; read-only mode if no
reliable lock. Cross-device CAS updates filter exact authenticated owner +
world + previous storage revision; verified readback before marking clean.
Persist uncertain sends; reconcile current remote revision and canonical
state/receipt fingerprint; conflicting data held, no last-write-wins.
No silent auto-seeding, overwrite on conflict or account mixing. No live
v2 cloud write until contract integration QA and version gating is tested.

RLS remains owner-only, no anon read/write, no service/secret keys in public
code; only approved publishable key. No shared auth config changes. For future
competitive or multiplayer play, server validates commands, ownership,
economy and receipt idempotency; client cannot be trusted as authority.
Cloud data/private art references are not public game assets.

## 5. Release compatibility and QA gate
Publish an immutable release ID derived from source commit with content-hashed
files and manifest (app build, module API and module versions, simulation and
content versions, readable and writable save versions, source SHA, dependencies
and asset hashes). Atomic single-file build or immutable filenames, no mixed
versions. Keep prior assets; never introduce service workers until cache
invalidation tested. Stable playable main retains last compatible release.
An older client must refuse writes to newer incompatible schema: server-side
version gate or separate v2 save storage with migration marker and read-only
legacy row. An online migration must disable old writes before declaring v2
active; do not assume client-only gating. Rollback must use a reader compatible
with migrated saves; backing up v1 is not permission to overwrite newer progress.
Release channels Experimental, Beta, Stable; one integrated source output.
Sable acceptance required before major integration/deploy. Retain previous
build/commit; owner controls public releases. On current v1 runtime none of
these contract v2 proposals are assumed operational.

P0 gates (before major integration): strict schema, invalid/future save
rejection; deterministic migration and exact legacy backup, interrupted/quota
transactions; registry dependency order 100 permutations, duplicate registration,
init/dispose failure/cleanup; replay equal tick at 30/60/120 FPS; duplicate
purchase/harvest and differing ID payload, stale and concurrent writers,
lost receipt recovery, restart offline log; owner-only RLS and no secret/public
private data; old/new build coexistence, reload, compatible rollback, old
writer blocked. Test actual user entry point; unknown results not green.

P1 targets before expanding world: static terrain cache/culling, chunk and
stable entity IDs, versioned crop/item/building content, shared coordinate/picking
API, distinct tap/drag/pinch/camera/UI gestures, resource cleanup. Targets
only (not measured): mobile 30+ FPS / p95 frame <=33.3ms and simulation <=5ms,
desktop 60 FPS / <=16.7ms and simulation <=3ms; cached/local startup <=3s/2s;
100% recovery fixtures on documented reference devices. Measure actual device,
duration, scene size, browser and config. P2 workers, adaptive quality/compression,
LOD, NPC routing, background progression, multiplayer prediction and SDK future
only. No speculative feature expansion while P0 open.
