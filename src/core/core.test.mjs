import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCore, createModule, manifest, tileToScreen, screenToTile,
  rngNext, moveStep, canonical, topoSort, TICK_MS, MAX_TICKS_PER_FRAME,
  applySharedCommand, advanceTick,
} from "./core.js";

const cmd = (id, type, payload, extra = {}) =>
  ({ id, worldId: "miniverse-local", actorId: "ren", type, payload, ...extra });
// dispatch queues FIFO; applied at next tick start
const apply = async (c, command) => { const p = c.dispatch(command); c.update(1); return p; };

test("manifest matches contract v0.2.1", () => {
  assert.deepEqual({ ...manifest, dependencies: { ...manifest.dependencies } },
    { id: "core", version: "0.2.1", apiVersion: "0.2", dependencies: {}, stateNamespace: "core" });
  assert.equal(TICK_MS, 50);
  assert.equal(MAX_TICKS_PER_FRAME, 5);
});

test("init/dispose idempotent; module wrapper works", async () => {
  const m = createModule({});
  await m.init(); await m.init();
  assert.equal(m.core.update(5).tick, 5);
  await m.dispose(); await m.dispose();
  assert.equal(m.core.update(5).tick, 5);
});

test("world shape: split tick/command/storage revisions, integer positions", async () => {
  const c = createCore(); await c.init();
  const s = c.getSnapshot();
  assert.equal(s.schemaVersion, 2);
  assert.deepEqual([s.tick, s.commandRevision, s.storageRevision], [0, 0, 0]);
  assert.deepEqual(s.modules.core.data.positions.ren, { x: 5000, z: 5000 });
  const r = await apply(c, cmd("a", "core/move", { x: 6000, z: 5000 },
    { expectedCommandRevision: 0 }));
  assert.deepEqual({ ...r }, { commandId: "a", status: "accepted", appliedTick: 0, commandRevision: 1 });
  assert.equal(c.getSnapshot().tick, 1); // tick advanced independently
  assert.equal(c.getSnapshot().storageRevision, 0);
});

test("core-move: integer movement 135/tick, snap and clear target", async () => {
  const c = createCore(); await c.init();
  await apply(c, cmd("m", "core/move", { x: 5270, z: 5000 }));
  // applied at tick0 start, movement system same tick: 5000->5135
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.ren, { x: 5135, z: 5000 });
  c.update(1);
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.ren, { x: 5270, z: 5000 });
  assert.deepEqual(c.getSnapshot().modules.core.data.movementTargets, {});
  assert.deepEqual(moveStep({ x: 0, z: 0 }, { x: 300, z: 400 }), { x: 81, z: 108 });
  assert.deepEqual(moveStep({ x: 11900, z: 0 }, { x: 12000, z: 0 }), { x: 12000, z: 0 });
});

test("duplicate id+same fingerprint returns exact receipt even when stale", async () => {
  const c = createCore(); await c.init();
  const first = await apply(c, cmd("dup", "core/move", { x: 6000, z: 5000 },
    { expectedCommandRevision: 0 }));
  const again = await c.dispatch(cmd("dup", "core/move", { x: 6000, z: 5000 },
    { expectedCommandRevision: 0 }));
  assert.equal(again, first);
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("same id differing fingerprint rejects COMMAND_ID_REUSE, original kept", async () => {
  const c = createCore(); await c.init();
  const first = await apply(c, cmd("dup", "core/move", { x: 6000, z: 5000 }));
  const reuse = await c.dispatch(cmd("dup", "core/move", { x: 7000, z: 5000 }));
  assert.equal(reuse.status, "rejected");
  assert.equal(reuse.errorCode, "COMMAND_ID_REUSE");
  assert.equal(await c.dispatch(cmd("dup", "core/move", { x: 6000, z: 5000 })), first);
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("receipts survive restart via export/restore (durable lookup)", async () => {
  const a = createCore(); await a.init();
  const first = await apply(a, cmd("x", "core/move", { x: 6000, z: 5000 }));
  const b = createCore({ receipts: a.getReceipts() }); await b.init();
  const again = await b.dispatch(cmd("x", "core/move", { x: 6000, z: 5000 }));
  assert.deepEqual({ ...again }, { ...first });
  assert.equal(b.getSnapshot().commandRevision, 0); // not re-applied
});

test("stale expectedCommandRevision rejects STALE_REVISION, no state change", async () => {
  const c = createCore(); await c.init();
  await apply(c, cmd("a", "core/move", { x: 6000, z: 5000 }));
  const r = await apply(c, cmd("b", "core/move", { x: 7000, z: 5000 },
    { expectedCommandRevision: 0 }));
  assert.equal(r.errorCode, "STALE_REVISION");
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("invalid payloads, unknown command, wrong world, non-integer target", async () => {
  const c = createCore(); await c.init();
  assert.equal((await apply(c, cmd("u", "agriculture/plant", {}))).errorCode, "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("v", "core/select-character", { character: "calla" }))).errorCode,
    "UNAUTHORIZED"); // legacy-only, forbidden for shared gameplay
  assert.equal((await apply(c, cmd("w", "core/move", { x: 12001, z: 0 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("x", "core/move", { x: 1.5, z: 0 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await c.dispatch({ type: "core/move", payload: {} })).errorCode, "INVALID_PAYLOAD");
  assert.equal((await apply(c, { ...cmd("y", "core/move", { x: 1, z: 1 }),
    worldId: "other" })).errorCode, "INVALID_PAYLOAD");
  assert.equal(c.getSnapshot().commandRevision, 0);
});

test("FIFO queue order at tick start; promise resolves on apply not queue", async () => {
  const c = createCore(); await c.init();
  let resolved = 0;
  const p1 = c.dispatch({ ...cmd("1", "core/move", { x: 6000, z: 6000 }), actorId: "calla" }).then((r) => (resolved++, r));
  const p2 = c.dispatch(cmd("2", "core/move", { x: 6000, z: 6000 })).then((r) => (resolved++, r));
  await Promise.resolve();
  assert.equal(resolved, 0); // merely queued
  c.update(1);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual([r1.commandRevision, r2.commandRevision], [1, 2]);
  // each core/move applied to its verified actor only
  assert.ok(c.getSnapshot().modules.core.data.movementTargets.calla);
  assert.ok(c.getSnapshot().modules.core.data.movementTargets.ren);
});

test("registry: namespace ownership, duplicates, freeze after boot", async () => {
  const c = createCore();
  c.registerModule({
    manifest: { id: "agriculture", version: "0.2.0", apiVersion: "0.2",
      dependencies: { core: "0.2.1" }, stateNamespace: "agriculture" },
    register(registry) {
      registry.registerCommand("agriculture/plant", {}, (owned, payload) =>
        payload.tileId
          ? { ok: true, data: { ...owned,
              plots: { ...owned.plots,
                [payload.tileId]: { cropId: "wheat", watered: false, growthTicks: 0 } } } }
          : { ok: false, errorCode: "INVALID_PAYLOAD" });
      assert.throws(() => registry.registerCommand("core/hijack", {}, () => {}), /CONFLICT/);
      assert.throws(() => registry.registerCommand("agriculture/plant", {}, () => {}), /CONFLICT/);
    },
    async init() {}, async dispose() {},
  });
  await c.init();
  const r = await apply(c, cmd("p", "agriculture/plant", { tileId: "3,3" }));
  assert.equal(r.status, "accepted");
  assert.equal(c.getSnapshot().modules.agriculture.data.plots["3,3"].cropId, "wheat");
});

test("topoSort lexicographic, missing/cyclic/duplicate/version failures", () => {
  const m = (id, dependencies = {}) => ({ id, version: "1", apiVersion: "0.2", dependencies });
  assert.deepEqual(topoSort([m("b", { a: "1" }), m("a"), m("c")]), ["a", "b", "c"]);
  assert.throws(() => topoSort([m("a", { z: "1" })]));
  assert.throws(() => topoSort([m("a", { b: "1" }), m("b", { a: "1" })]));
  assert.throws(() => topoSort([m("a"), m("a")]));
  assert.throws(() => topoSort([{ ...m("a"), apiVersion: "0.1" }]));
});

test("init failure rolls back in reverse; dispose cleanup even on throw", async () => {
  const log = [];
  const mod = (id, deps, failInit = false, failDispose = false) => ({
    manifest: { id, version: "1", apiVersion: "0.2", dependencies: deps },
    register() {},
    async init() { log.push(`init:${id}`); if (failInit) throw new Error("boom"); },
    async dispose() { log.push(`dispose:${id}`); if (failDispose) throw new Error("x"); },
  });
  const c = createCore();
  c.registerModule(mod("aaa", {}));
  c.registerModule(mod("bbb", { aaa: "1" }, true));
  await assert.rejects(c.init(), /boom/);
  assert.deepEqual(log, ["init:aaa", "init:bbb", "dispose:aaa"]);
});

test("systems run priority asc then ID; one state event per tick", async () => {
  const c = createCore(); const order = [];
  c.registerModule({
    manifest: { id: "zzz", version: "1", apiVersion: "0.2", dependencies: {} },
    register(r) {
      r.registerSystem("zzz/b", 10, () => { order.push("b"); });
      r.registerSystem("zzz/a", 10, () => { order.push("a"); });
      r.registerSystem("zzz/first", 1, () => { order.push("first"); });
    },
    async init() {}, async dispose() {},
  });
  await c.init();
  const events = [];
  c.subscribe("state:changed", (e) => events.push(e));
  c.update(2);
  assert.deepEqual(order, ["first", "a", "b", "first", "a", "b"]);
  assert.deepEqual(events.map((e) => [e.seq, e.tick]), [[1, 1], [2, 2]]);
});

test("tick cap 5/frame, pause/hidden off, accumulator discards backlog", async () => {
  const c = createCore(); await c.init();
  assert.equal(c.update(100).tick, 5);
  c.setPaused(true); assert.equal(c.update(5).tick, 5); c.setPaused(false);
  c.setVisible(false); assert.equal(c.advanceTime(1000).tick, 5); c.setVisible(true);
  assert.equal(c.advanceTime(120).tick, 7); // 2 ticks, 20ms remainder
  assert.equal(c.advanceTime(30).tick, 8);
  assert.equal(c.advanceTime(100000).tick, 13); // capped 5, backlog discarded
  assert.equal(c.advanceTime(49).tick, 13);
});

test("storageRevision only after confirmed write CAS", async () => {
  const c = createCore(); await c.init();
  assert.deepEqual(c.confirmStorageWrite(9), { ok: false, errorCode: "STALE_REVISION" });
  assert.deepEqual(c.confirmStorageWrite(0), { ok: true, storageRevision: 1 });
  await apply(c, cmd("a", "core/move", { x: 6000, z: 5000 }));
  assert.equal(c.getSnapshot().storageRevision, 1);
});

test("xorshift32 deterministic, nonzero state persisted", async () => {
  assert.equal(rngNext(1), rngNext(1));
  assert.throws(() => rngNext(0), /INVALID_SEED/);
  const a = createCore({ initialState: { seed: 42 } });
  const b = createCore({ initialState: { seed: 42 } });
  assert.deepEqual([a.nextRandom(), a.nextRandom()], [b.nextRandom(), b.nextRandom()]);
  assert.equal(a.getSnapshot().seed, b.getSnapshot().seed);
});

test("canonical fingerprint sorted keys, rejects non-JSON", () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.throws(() => canonical({ x: NaN }));
  assert.throws(() => canonical({ x: undefined }));
});

test("isometric transforms round-trip; snapshot frozen", async () => {
  const cam = { x: 400, y: 40 };
  for (const [x, z] of [[0, 0], [11, 11], [3.5, 7.25]]) {
    const s = tileToScreen(x, z, cam), t = screenToTile(s.x, s.y, cam);
    assert.ok(Math.abs(t.x - x) < 1e-9 && Math.abs(t.z - z) < 1e-9);
  }
  const c = createCore(); await c.init();
  assert.throws(() => { c.getSnapshot().tick = 9; }, TypeError);
});

test("command replay deterministic at equal tick", async () => {
  const run = async () => {
    const c = createCore(); await c.init();
    const p1 = c.dispatch({ ...cmd("1", "core/move", { x: 8000, z: 8000 }), actorId: "calla" });
    const p2 = c.dispatch(cmd("2", "core/move", { x: 8000, z: 8000 }));
    c.update(5); await Promise.all([p1, p2]);
    return JSON.stringify(c.getSnapshot());
  };
  assert.equal(await run(), await run());
});

// --- Son247/248 P0 actual-module regressions ---
import { initialWorld, validateWorld } from "./core.js";

test("P0 initial world valid: 18 plots; malformed/future hydration rejected", () => {
  const w = initialWorld();
  assert.equal(Object.keys(w.modules.agriculture.data.plots).length, 18);
  // Normative starting economy: 240 coins / 8 wheat_seed (Son253, Will308).
  assert.equal(w.modules.agriculture.data.economy.coins, 240);
  assert.equal(w.modules.agriculture.data.inventory.wheat_seed, 8);
  assert.equal(w.modules.agriculture.data.inventory.wheat, 0);
  assert.ok(validateWorld(w));
  // Hydration overrides are preserved, not reset to starting economy.
  const migrated = initialWorld({ modules: { ...w.modules,
    agriculture: { version: 1, data: { ...w.modules.agriculture.data,
      inventory: { wheat_seed: 3, wheat: 2 }, economy: { coins: 17 } } } } });
  assert.equal(migrated.modules.agriculture.data.economy.coins, 17);
  assert.equal(migrated.modules.agriculture.data.inventory.wheat_seed, 3);
  assert.throws(() => initialWorld({ schemaVersion: 3 }), /INCOMPATIBLE_VERSION/);
  assert.throws(() => createCore({ initialState: { modules: {} } }), /INVALID_PAYLOAD/);
  const bad = initialWorld(); bad.modules.agriculture.data.plots = {};
  assert.throws(() => createCore({ initialState: bad }), /INVALID_PAYLOAD/);
  const extra = initialWorld(); extra.hack = 1;
  assert.throws(() => createCore({ initialState: extra }), /INVALID_PAYLOAD/);
});

test("P0 core/move normative; move-target and extra payload rejected", async () => {
  const c = createCore(); await c.init();
  assert.equal((await apply(c, cmd("a", "core/move", { x: 6000, z: 5000 }))).status, "accepted");
  assert.equal((await apply(c, cmd("b", "core/move-target", { x: 1, z: 1 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("c", "core/select-character",
    { character: "calla", extra: true }))).errorCode, "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("d", "core/move", { x: 1, z: 1, extra: 1 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal("activeCharacter" in c.getSnapshot().modules.core.data, false);
});

test("P0 handler gets owned data only; full-world/cross-namespace return rejected", async () => {
  const c = createCore(); let seen;
  c.registerModule({
    manifest: { id: "agriculture", version: "0.2.0", apiVersion: "0.2",
      dependencies: { core: "0.2.1" }, stateNamespace: "agriculture" },
    register(r) {
      r.registerCommand("agriculture/plant",
        { type: "object", properties: { tileId: { type: "string" } },
          required: ["tileId"], additionalProperties: false },
        (owned, payload, snapshot) => {
          seen = { owned, snapshotWorldId: snapshot.worldId };
          if (payload.tileId === "evil")
            return { ok: true, state: { ...snapshot,
              modules: { ...snapshot.modules,
                core: { version: 2, data: { ...snapshot.modules.core.data,
                  positions: { ren: { x: 0, z: 0 }, calla: { x: 0, z: 0 } } } } } } };
          return { ok: true, data: { ...owned, harvests: owned.harvests + 1 } };
        });
    },
    async init() {}, async dispose() {},
  });
  await c.init();
  assert.equal((await apply(c, cmd("p1", "agriculture/plant", { tileId: "3,3" }))).status,
    "accepted");
  assert.equal(seen.owned.worldId, undefined); // no full world as owned
  assert.ok(seen.owned.plots);
  assert.equal(seen.snapshotWorldId, "miniverse-local"); // snapshot is 3rd arg
  assert.equal((await apply(c, cmd("p2", "agriculture/plant",
    { tileId: "3,3", extra: true }))).errorCode, "INVALID_PAYLOAD"); // schema enforced
  assert.equal((await apply(c, cmd("p3", "agriculture/plant", { tileId: "evil" }))).errorCode,
    "CONFLICT");
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.ren, { x: 5000, z: 5000 }); // untouched
});

test("P0 renderer invoked prev/current/alpha on update and advanceTime", async () => {
  const c = createCore(); const calls = [];
  c.registerModule({
    manifest: { id: "visuals", version: "1", apiVersion: "0.2", dependencies: {} },
    register(r) { r.registerRenderer("visuals/main", (prev, cur, alpha) =>
      calls.push([prev.tick, cur.tick, alpha])); },
    async init() {}, async dispose() {},
  });
  await c.init();
  c.update(1);
  c.advanceTime(75); // 1 tick + 25ms remainder -> alpha 0.5
  assert.deepEqual(calls, [[0, 1, 0], [1, 2, 0.5]]);
});

test("P0 commit snapshot pre-system; hook false rolls back; re-entrant next tick", async () => {
  const commits = [];
  const c = createCore({ commitSnapshot: (commit) => { commits.push(commit); },
    commitTick: async () => {} });
  await c.init();
  const p = c.dispatch(cmd("m", "core/move", { x: 6000, z: 5000 }));
  c.update(1);
  assert.equal((await p).status, "accepted");
  assert.equal(commits.length, 1);
  assert.equal(commits[0].appliedTick, 0);
  // snapshot taken before movement system: target set, position not yet moved
  assert.deepEqual(commits[0].snapshot.modules.core.data.positions.ren, { x: 5000, z: 5000 });
  assert.deepEqual(c.getCommitSnapshot().receipts[0].status, "accepted");

  let refuse = true;
  const blocked = createCore({ commitSnapshot: () => !refuse ? undefined : false,
    commitTick: async () => {} });
  await blocked.init();
  const q = blocked.dispatch(cmd("s", "core/move", { x: 9000, z: 5000 }));
  blocked.update(1);
  assert.equal((await q).errorCode, "CONFLICT");
  assert.deepEqual(blocked.getSnapshot().modules.core.data.movementTargets, {});
  assert.equal(blocked.getSnapshot().commandRevision, 0);
  assert.deepEqual(blocked.getReceipts(), []); // no undurable CONFLICT cached
  refuse = false;
  const retry = blocked.dispatch(cmd("s", "core/move", { x: 9000, z: 5000 }));
  blocked.update(1);
  assert.equal((await retry).status, "accepted"); // exact redispatch retries fresh
  await blocked.flush();
});

test("P0 async: per-command await at T then commitTick T+1, serialized", async () => {
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const c = createCore({
    commitCommand: async (commit) => {
      order.push(`cmd:${commit.receipt.commandId}@${commit.appliedTick}:rev${commit.commandRevision}`);
      if (commit.receipt.commandId === "a") await gate;
    },
    commitTick: async (commit) => { order.push(`tick:${commit.tick}`); },
  });
  await c.init();
  let resolved = 0;
  const p1 = c.dispatch({ ...cmd("a", "core/move", { x: 6000, z: 6000 }), actorId: "calla" })
    .then((r) => (resolved++, r));
  const p2 = c.dispatch(cmd("b", "core/move", { x: 6000, z: 5000 }));
  c.update(1); c.update(1); // concurrent update must not interleave ticks
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved, 0); // receipt gated on durable commit
  assert.equal(c.getSnapshot().tick, 0);
  assert.deepEqual(order, ["cmd:a@0:rev1"]); // b not started, no tick commit
  release();
  assert.equal((await p1).status, "accepted");
  assert.equal((await p2).status, "accepted");
  await c.flush();
  assert.deepEqual(order, ["cmd:a@0:rev1", "cmd:b@0:rev2", "tick:1", "tick:2"]);
  assert.equal(c.getSnapshot().tick, 2);
  assert.equal(c.getTickCommit().snapshot.tick, 2);
});

test("P0 async: ambiguous reject holds pending, flush retries same operationId", async () => {
  const seen = [];
  let attempts = 0;
  const c = createCore({
    commitCommand: async (commit) => {
      seen.push(commit.operationId);
      if (++attempts === 1) throw new Error("IDB ambiguous");
    },
    commitTick: async () => { seen.push("tick"); },
  });
  await c.init();
  let resolved = false;
  const p = c.dispatch(cmd("x", "core/move", { x: 6000, z: 5000 }))
    .then((r) => (resolved = true, r));
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved, false);
  assert.match(c.getPersistencePending().operationId, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(c.getSnapshot().tick, 0);
  await c.flush(); // idempotent retry, exact same operationId
  assert.equal((await p).status, "accepted");
  assert.equal(seen[0], seen[1]); assert.match(seen[0], /^[A-Za-z0-9_-]{1,64}$/); assert.equal(seen[2], "tick");
  assert.equal(c.getPersistencePending(), null);
  assert.equal(c.getSnapshot().tick, 1);
});

test("P0 async: duplicate while pending shares receipt, hook once; false rolls back only that command", async () => {
  const commits = [];
  const c = createCore({
    commitCommand: async (commit) => {
      commits.push(commit.receipt.commandId);
      return commit.receipt.commandId !== "bad";
    },
    commitTick: async () => {},
  });
  await c.init();
  const p1 = c.dispatch({ ...cmd("ok", "core/move", { x: 6000, z: 6000 }), actorId: "calla" });
  const dup = c.dispatch({ ...cmd("ok", "core/move", { x: 6000, z: 6000 }), actorId: "calla" });
  const bad = c.dispatch(cmd("bad", "core/move", { x: 7000, z: 5000 }));
  c.update(1);
  assert.equal((await p1).status, "accepted");
  assert.equal(await dup, await p1);
  assert.equal((await bad).errorCode, "CONFLICT");
  await c.flush();
  assert.deepEqual(commits, ["ok", "bad"]); // duplicate never re-committed
  assert.ok(c.getSnapshot().modules.core.data.movementTargets.calla); // ok stands
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("P0 async: commitTick delay keeps tick invisible until durable", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const c = createCore({ commitCommand: async () => {},
    commitTick: async () => { await gate; } });
  await c.init();
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.getSnapshot().tick, 0);
  release();
  await c.flush();
  assert.equal(c.getSnapshot().tick, 1);
});

test("Son255: opaque operationIds, exact command envelope, durable-only publish", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const commits = [];
  const c = createCore({
    commitCommand: async (commit) => { commits.push(commit); await gate; },
    commitTick: async (commit) => { commits.push(commit); },
  });
  await c.init();
  const command = { ...cmd("sel-1", "core/move", { x: 6000, z: 6000 }), actorId: "calla" };
  const p = c.dispatch(command);
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  // Command applied internally but NOT durable: published view has no target.
  assert.deepEqual(c.getSnapshot().modules.core.data.movementTargets, {});
  assert.equal(commits.length, 1);
  assert.match(commits[0].operationId, /^[A-Za-z0-9_-]{1,64}$/);
  assert.deepEqual(commits[0].command, command); // exact command in envelope
  release();
  assert.equal((await p).status, "accepted");
  await c.flush();
  assert.ok(c.getSnapshot().modules.core.data.movementTargets.calla);
  const tick = commits.find((x) => x.kind === "tick");
  assert.match(tick.operationId, /^[A-Za-z0-9_-]{1,64}$/);
  assert.ok(tick.operationId.includes("tick1"));
  assert.notEqual(tick.operationId, commits[0].operationId);
});

test("Son255: pending tick backlog bounded behind blocked commit", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  let first = true;
  const c = createCore({ commitCommand: async () => {},
    commitTick: async () => { if (first) { first = false; await gate; } } });
  await c.init();
  for (let i = 0; i < 20; i++) c.update(5); // would queue 100 unbounded
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(c.getPendingTickBacklog() <= 25, `backlog ${c.getPendingTickBacklog()}`);
  assert.equal(c.getSnapshot().tick, 0); // nothing durable yet
  release();
  await c.flush();
  assert.equal(c.getSnapshot().tick, 25); // capped total, excess discarded
  assert.equal(c.getPendingTickBacklog(), 0);
});

// --- Contract v0.2.1 pin f7f83fea (plan REV7): Core namespace2 ---
import { migrateCore1To2, validateCoreData, CHARACTER_IDS } from "./core.js";

test("v0.2.1 namespace2: ren/calla slots, no activeCharacter, Core1 rejected", () => {
  const w = initialWorld();
  assert.equal(w.modules.core.version, 2);
  assert.deepEqual(Object.keys(w.modules.core.data.positions), ["ren", "calla"]);
  assert.equal("activeCharacter" in w.modules.core.data, false);
  assert.ok(validateCoreData(w.modules.core.data));
  assert.deepEqual([...CHARACTER_IDS], ["ren", "calla"]);
  const core1 = initialWorld();
  core1.modules.core = { version: 1, data: { activeCharacter: "Ren",
    positions: { Ren: { x: 1, z: 2 }, Calla: { x: 3, z: 4 } }, movementTargets: {} } };
  assert.equal(validateWorld(core1), false); // older readers/writers rejected
});

test("v0.2.1 migrateCore1To2: exact remap, preference local only", () => {
  const { data, localPreference } = migrateCore1To2({
    activeCharacter: "Calla",
    positions: { Ren: { x: 111, z: 222 }, Calla: { x: 333, z: 444 } },
    movementTargets: { Ren: { x: 500, z: 600 } } });
  assert.deepEqual(data, { positions: { ren: { x: 111, z: 222 },
    calla: { x: 333, z: 444 } }, movementTargets: { ren: { x: 500, z: 600 } } });
  assert.equal(localPreference, "calla");
  assert.ok(validateCoreData(data));
  assert.throws(() => migrateCore1To2({ activeCharacter: "Ren" }), /INVALID_PAYLOAD/);
});

test("v0.2.1 actor-aware move: verified actor only, spoof/select rejected", async () => {
  const c = createCore(); await c.init();
  // Unverified actor cannot move anyone.
  assert.equal((await apply(c, { ...cmd("a", "core/move", { x: 9000, z: 5000 }),
    actorId: "local" })).errorCode, "UNAUTHORIZED");
  // Payload cannot name a character.
  assert.equal((await apply(c, cmd("b", "core/move",
    { x: 9000, z: 5000, character: "calla" }))).errorCode, "INVALID_PAYLOAD");
  // Both slots move concurrently in one tick, independently.
  const p1 = c.dispatch(cmd("c", "core/move", { x: 5270, z: 5000 }));
  const p2 = c.dispatch({ ...cmd("d", "core/move", { x: 5730, z: 5000 }), actorId: "calla" });
  c.update(1);
  assert.equal((await p1).status, "accepted");
  assert.equal((await p2).status, "accepted");
  const d = c.getSnapshot().modules.core.data;
  assert.deepEqual(d.positions.ren, { x: 5135, z: 5000 });
  assert.deepEqual(d.positions.calla, { x: 5865, z: 5000 });
});

test("v0.2.1 critical system throw aborts candidate, tick halts, surfaced", async () => {
  const c = createCore();
  c.registerModule({
    manifest: { id: "agriculture", version: "0.2.1", apiVersion: "0.2",
      dependencies: { core: "0.2.1" }, stateNamespace: "agriculture" },
    register(r) { r.registerSystem("agriculture/boom", 10,
      () => { throw new Error("growth exploded"); }); },
    async init() {}, async dispose() {},
  });
  await c.init();
  const events = [];
  c.subscribe("save:status", (e) => events.push(e));
  // Command at tick0 stands (durable seam), systems abort: no tick advance,
  // movement from that tick rolled back with the candidate.
  const r = await apply(c, cmd("m", "core/move", { x: 9000, z: 5000 }));
  assert.equal(r.status, "accepted");
  assert.equal(c.getSnapshot().tick, 0);
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.ren, { x: 5000, z: 5000 });
  assert.deepEqual(c.getSystemError(),
    { systemId: "agriculture/boom", tick: 0, message: "growth exploded" });
  assert.equal(events.at(-1).status, "system-error");
  c.update(5); // halted, never silently skips past the failure
  assert.equal(c.getSnapshot().tick, 0);
});

test("v0.2.1 invalid system return aborts candidate (no silent skip)", async () => {
  const c = createCore();
  c.registerModule({
    manifest: { id: "agriculture", version: "0.2.1", apiVersion: "0.2",
      dependencies: { core: "0.2.1" }, stateNamespace: "agriculture" },
    register(r) { r.registerSystem("agriculture/bad", 10, () => ({ nope: true })); },
    async init() {}, async dispose() {},
  });
  await c.init();
  c.update(1);
  assert.equal(c.getSnapshot().tick, 0);
  assert.equal(c.getSystemError().message, "INVALID_NAMESPACE_DATA");
  assert.equal(c.getSnapshot().modules.agriculture.data.economy.coins, 240);
});

// --- Son259 typed-durability P0 ---
test("typed durability: both hooks or none", () => {
  assert.throws(() => createCore({ commitTick: async () => {} }), /both/);
  assert.throws(() => createCore({ commitCommand: async () => {} }), /both/);
  assert.throws(() => createCore({ commitSnapshot: () => {} }), /both/);
  assert.ok(createCore({}));
  assert.ok(createCore({ commitCommand: async () => {}, commitTick: async () => {} }));
});

test("typed durability: conflict/retryable/unverified never accepted, exact retry", async () => {
  for (const bad of [{ kind: "conflict" }, { kind: "retryable" },
                     { kind: "unverified" }, { status: "committed" },
                     { status: "duplicate" }, "ok", 42, null]) {
    let attempts = 0; const ops = [];
    const c = createCore({
      commitCommand: async (commit) => { ops.push(commit.operationId);
        return ++attempts === 1 ? bad : { kind: "committed", operationId: commit.operationId,
          receipt: commit.receipt, fingerprint: commit.fingerprint,
          commandRevision: commit.commandRevision }; },
      commitTick: async () => {},
    });
    await c.init();
    let resolved = false;
    const p = c.dispatch(cmd("t", "core/move", { x: 6000, z: 5000 }))
      .then((r) => (resolved = true, r));
    c.update(1);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resolved, false, JSON.stringify(bad));
    assert.deepEqual(c.getReceipts(), []); // no precommit leak
    assert.ok(c.getPersistencePending());
    await c.flush(); // retry exact same operationId
    assert.equal((await p).status, "accepted");
    assert.equal(ops[0], ops[1]);
    assert.equal(c.getReceipts().length, 1); // durable only after commit
  }
});

test("typed durability: duplicate only after exact verification; fatal no cache", async () => {
  let attempts = 0;
  const c = createCore({
    commitCommand: async (commit) => {
      attempts++;
      if (attempts === 1) return { kind: "duplicate", operationId: commit.operationId }; // no proof: forged
      if (attempts === 2) return { kind: "committed", operationId: commit.operationId,
        receipt: { ...commit.receipt, status: "rejected" }, // mismatched receipt
        fingerprint: commit.fingerprint, commandRevision: commit.commandRevision };
      return { kind: "duplicate", operationId: commit.operationId,
        receipt: commit.receipt, fingerprint: commit.fingerprint,
        commandRevision: commit.commandRevision };
    },
    commitTick: async () => {},
  });
  await c.init();
  const p = c.dispatch(cmd("d", "core/move", { x: 6000, z: 5000 }));
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(c.getReceipts(), []);
  const f1 = c.flush(); // one retry trigger per flush/update
  await new Promise((r) => setTimeout(r, 20));
  await c.flush(); await f1;
  assert.equal((await p).status, "accepted");
  assert.equal(attempts, 3);

  let fatal = true;
  const f = createCore({
    commitCommand: async () => fatal ? { kind: "fatal" } : undefined,
    commitTick: async () => {},
  });
  await f.init();
  const q = f.dispatch(cmd("f", "core/move", { x: 6000, z: 5000 }));
  f.update(1);
  assert.equal((await q).errorCode, "CONFLICT");
  await f.flush();
  assert.deepEqual(f.getReceipts(), []); // fatal caches nothing undurable
  fatal = false;
  const q2 = f.dispatch(cmd("f", "core/move", { x: 6000, z: 5000 }));
  f.update(1);
  assert.equal((await q2).status, "accepted");
  await f.flush();
});

test("typed durability: getReceipts hides gated precommit receipt", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const c = createCore({
    commitCommand: async () => { await gate; },
    commitTick: async () => {},
  });
  await c.init();
  const p = c.dispatch(cmd("g", "core/move", { x: 6000, z: 5000 }));
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(c.getReceipts(), []); // applied internally, not durable
  release();
  assert.equal((await p).status, "accepted");
  await c.flush();
  assert.equal(c.getReceipts().length, 1);
  assert.equal(c.getReceipts()[0].receipt.commandId, "g");
});

test("shared mode: legacy true/undefined never durable, exact kind proof is", async () => {
  let attempts = 0;
  const c = createCore({ persistenceMode: "shared",
    commitCommand: async (commit) => {
      attempts++;
      if (attempts === 1) return true;      // legacy fallback removed
      if (attempts === 2) return undefined; // legacy fallback removed
      return { kind: "committed", proof: { operationId: commit.operationId,
        receipt: commit.receipt, fingerprint: commit.fingerprint,
        commandRevision: commit.commandRevision } };
    },
    commitTick: async (commit) => ({ kind: "committed",
      operationId: commit.operationId, tick: commit.tick,
      appliedTick: commit.appliedTick, commandRevision: commit.commandRevision }),
  });
  await c.init();
  let resolved = false;
  const p = c.dispatch(cmd("s", "core/move", { x: 6000, z: 5000 }))
    .then((r) => (resolved = true, r));
  c.update(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved, false);
  const f1 = c.flush(); // retry -> undefined, still pending
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved, false);
  await c.flush(); await f1; // retry -> exact kind proof
  assert.equal((await p).status, "accepted");
  await c.flush();
  assert.equal(c.getSnapshot().tick, 1);
});

const agriStub = (seen = {}) => ({ manifest: { id: "agriculture", version: "1.0.0",
    apiVersion: "0.2", dependencies: {}, stateNamespace: "agriculture" },
  register(reg) {
    reg.registerCommand("agriculture/earn",
      { type: "object", properties: { coins: { type: "integer", minimum: 1 } },
        required: ["coins"], additionalProperties: false },
      (data, payload, _snap, ctx) => { seen.commandContext = ctx;
        return { ok: true, data: { ...data,
          economy: { coins: data.economy.coins + payload.coins } } }; });
    reg.registerSystem("agriculture/grow", 10,
      (_data, _snap, ctx) => { seen.systemContext = ctx; return undefined; });
  } });

test("portable kernel: applySharedCommand at T, advanceTick T+1, pure", () => {
  const snap = initialWorld();
  const before = JSON.stringify(snap);
  const move = cmd("k1", "core/move", { x: 6000, z: 5000 });
  const r = applySharedCommand(snap, move,
    { actorId: "ren", verified: true, appliedTick: 0, eventSequence: 7 },
    { modules: [agriStub()] });
  assert.equal(r.receipt.status, "accepted");
  assert.equal(r.tick, 0); // command at T, no tick advance
  assert.equal(r.commandRevision, 1);
  assert.equal(r.snapshot.modules.core.data.positions.ren.x, 5000); // systems not run
  assert.equal(JSON.stringify(snap), before); // input unmutated
  assert.deepEqual({ ...r.context },
    { actorId: "ren", appliedTick: 0, eventSequence: 7 });
  assert.equal(Object.isFrozen(r.context), true);
  const t1 = advanceTick(r.snapshot,
    { modules: [agriStub()], context: { appliedTick: 0, eventSequence: 8 } });
  assert.equal(t1.tick, 1);
  assert.equal(t1.snapshot.modules.core.data.positions.ren.x, 5135); // +135/tick
  // exact duplicate with restored receipts: no revision bump
  const dup = applySharedCommand(r.snapshot, move,
    { actorId: "ren", verified: true },
    { receipts: r.receipts, modules: [agriStub()] });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.commandRevision, 1);
  // unverified / mismatched actor: rejected, no mutation
  for (const ctx of [{ actorId: "ren" }, { actorId: "calla", verified: true },
                     { actorId: "ren", verified: false }]) {
    const bad = applySharedCommand(snap, cmd("k2", "core/move", { x: 1, z: 1 }), ctx);
    assert.equal(bad.receipt.errorCode, "UNAUTHORIZED");
    assert.equal(bad.commandRevision, 0);
  }
});

test("portable kernel: real module reducers register synchronously", () => {
  const seen = {};
  const r = applySharedCommand(initialWorld(),
    cmd("a1", "agriculture/earn", { coins: 5 }),
    { actorId: "ren", verified: true, appliedTick: 0, eventSequence: 42 },
    { modules: [agriStub(seen)] });
  assert.equal(r.receipt.status, "accepted");
  assert.equal(r.snapshot.modules.agriculture.data.economy.coins, 245);
  // immutable verified context reaches the module handler verbatim
  assert.deepEqual({ ...seen.commandContext },
    { actorId: "ren", appliedTick: 0, eventSequence: 42, commandId: "a1" });
  assert.equal(Object.isFrozen(seen.commandContext), true);
  assert.equal(advanceTick(r.snapshot,
    { modules: [agriStub(seen)], context: { appliedTick: 0, eventSequence: 43 } }).tick, 1);
  assert.deepEqual({ ...seen.systemContext }, { appliedTick: 0, eventSequence: 43 });
  assert.equal(Object.isFrozen(seen.systemContext), true);
});

test("portable kernel: absent required module and stale context rejected (Son269 P0)", () => {
  const snap = initialWorld();
  const before = JSON.stringify(snap);
  // direct tick without Agriculture: no advance, truthful blocker
  const t = advanceTick(snap);
  assert.equal(t.tick, 0);
  assert.deepEqual(t.missingModules, ["agriculture"]);
  assert.equal(t.systemError.code, "CONFLICT");
  assert.equal(JSON.stringify(t.snapshot), before);
  // direct command without Agriculture: rejected, no mutation/revision
  const r = applySharedCommand(snap, cmd("m1", "core/move", { x: 6000, z: 5000 }),
    { actorId: "ren", verified: true, appliedTick: 0, eventSequence: 1 });
  assert.equal(r.receipt.status, "rejected");
  assert.equal(r.receipt.errorCode, "CONFLICT");
  assert.deepEqual(r.missingModules, ["agriculture"]);
  assert.equal(r.commandRevision, 0);
  assert.equal(JSON.stringify(r.snapshot), before);
  // stale appliedTick / malformed eventSequence: rejected both paths
  const stale = applySharedCommand(snap, cmd("m2", "core/move", { x: 6000, z: 5000 }),
    { actorId: "ren", verified: true, appliedTick: 9, eventSequence: 1 },
    { modules: [agriStub()] });
  assert.equal(stale.receipt.errorCode, "UNAUTHORIZED");
  const badSeq = advanceTick(snap,
    { modules: [agriStub()], context: { appliedTick: 0, eventSequence: -1 } });
  assert.equal(badSeq.tick, 0);
  assert.equal(badSeq.systemError.code, "UNAUTHORIZED");
});
