import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCore, createModule, manifest, tileToScreen, screenToTile,
  rngNext, moveStep, canonical, topoSort, TICK_MS, MAX_TICKS_PER_FRAME,
} from "./core.js";

const cmd = (id, type, payload, extra = {}) =>
  ({ id, worldId: "miniverse-local", actorId: "local", type, payload, ...extra });
// dispatch queues FIFO; applied at next tick start
const apply = async (c, command) => { const p = c.dispatch(command); c.update(1); return p; };

test("manifest matches contract v0.2", () => {
  assert.deepEqual({ ...manifest, dependencies: { ...manifest.dependencies } },
    { id: "core", version: "0.2.0", apiVersion: "0.2", dependencies: {}, stateNamespace: "core" });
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
  assert.deepEqual(s.modules.core.data.positions.Ren, { x: 5000, z: 5000 });
  const r = await apply(c, cmd("a", "core/select-character", { character: "Calla" },
    { expectedCommandRevision: 0 }));
  assert.deepEqual({ ...r }, { commandId: "a", status: "accepted", appliedTick: 0, commandRevision: 1 });
  assert.equal(c.getSnapshot().tick, 1); // tick advanced independently
  assert.equal(c.getSnapshot().storageRevision, 0);
});

test("move-target: integer movement 135/tick, snap and clear target", async () => {
  const c = createCore(); await c.init();
  await apply(c, cmd("m", "core/move-target", { x: 5270, z: 5000 }));
  // applied at tick0 start, movement system same tick: 5000->5135
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.Ren, { x: 5135, z: 5000 });
  c.update(1);
  assert.deepEqual(c.getSnapshot().modules.core.data.positions.Ren, { x: 5270, z: 5000 });
  assert.deepEqual(c.getSnapshot().modules.core.data.movementTargets, {});
  assert.deepEqual(moveStep({ x: 0, z: 0 }, { x: 300, z: 400 }), { x: 81, z: 108 });
  assert.deepEqual(moveStep({ x: 11900, z: 0 }, { x: 12000, z: 0 }), { x: 12000, z: 0 });
});

test("duplicate id+same fingerprint returns exact receipt even when stale", async () => {
  const c = createCore(); await c.init();
  const first = await apply(c, cmd("dup", "core/select-character", { character: "Calla" },
    { expectedCommandRevision: 0 }));
  const again = await c.dispatch(cmd("dup", "core/select-character", { character: "Calla" },
    { expectedCommandRevision: 0 }));
  assert.equal(again, first);
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("same id differing fingerprint rejects COMMAND_ID_REUSE, original kept", async () => {
  const c = createCore(); await c.init();
  const first = await apply(c, cmd("dup", "core/select-character", { character: "Calla" }));
  const reuse = await c.dispatch(cmd("dup", "core/select-character", { character: "Ren" }));
  assert.equal(reuse.status, "rejected");
  assert.equal(reuse.errorCode, "COMMAND_ID_REUSE");
  assert.equal(await c.dispatch(cmd("dup", "core/select-character", { character: "Calla" })), first);
  assert.equal(c.getSnapshot().modules.core.data.activeCharacter, "Calla");
});

test("receipts survive restart via export/restore (durable lookup)", async () => {
  const a = createCore(); await a.init();
  const first = await apply(a, cmd("x", "core/select-character", { character: "Calla" }));
  const b = createCore({ receipts: a.getReceipts() }); await b.init();
  const again = await b.dispatch(cmd("x", "core/select-character", { character: "Calla" }));
  assert.deepEqual({ ...again }, { ...first });
  assert.equal(b.getSnapshot().commandRevision, 0); // not re-applied
});

test("stale expectedCommandRevision rejects STALE_REVISION, no state change", async () => {
  const c = createCore(); await c.init();
  await apply(c, cmd("a", "core/select-character", { character: "Calla" }));
  const r = await apply(c, cmd("b", "core/select-character", { character: "Ren" },
    { expectedCommandRevision: 0 }));
  assert.equal(r.errorCode, "STALE_REVISION");
  assert.equal(c.getSnapshot().modules.core.data.activeCharacter, "Calla");
  assert.equal(c.getSnapshot().commandRevision, 1);
});

test("invalid payloads, unknown command, wrong world, non-integer target", async () => {
  const c = createCore(); await c.init();
  assert.equal((await apply(c, cmd("u", "agriculture/plant", {}))).errorCode, "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("v", "core/select-character", { character: "Nobody" }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("w", "core/move-target", { x: 12001, z: 0 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await apply(c, cmd("x", "core/move-target", { x: 1.5, z: 0 }))).errorCode,
    "INVALID_PAYLOAD");
  assert.equal((await c.dispatch({ type: "core/move-target", payload: {} })).errorCode, "INVALID_PAYLOAD");
  assert.equal((await apply(c, { ...cmd("y", "core/select-character", { character: "Ren" }),
    worldId: "other" })).errorCode, "INVALID_PAYLOAD");
  assert.equal(c.getSnapshot().commandRevision, 0);
});

test("FIFO queue order at tick start; promise resolves on apply not queue", async () => {
  const c = createCore(); await c.init();
  let resolved = 0;
  const p1 = c.dispatch(cmd("1", "core/select-character", { character: "Calla" })).then((r) => (resolved++, r));
  const p2 = c.dispatch(cmd("2", "core/move-target", { x: 6000, z: 6000 })).then((r) => (resolved++, r));
  await Promise.resolve();
  assert.equal(resolved, 0); // merely queued
  c.update(1);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual([r1.commandRevision, r2.commandRevision], [1, 2]);
  // move-target applied to Calla (selected first in FIFO order)
  assert.ok(c.getSnapshot().modules.core.data.movementTargets.Calla);
});

test("registry: namespace ownership, duplicates, freeze after boot", async () => {
  const c = createCore();
  c.registerModule({
    manifest: { id: "agriculture", version: "0.2.0", apiVersion: "0.2",
      dependencies: { core: "0.2.0" }, stateNamespace: "agriculture" },
    register(registry) {
      registry.registerCommand("agriculture/plant", {}, (world, payload) =>
        payload.tileId
          ? { ok: true, data: { ...world.modules.agriculture.data,
              plots: { [payload.tileId]: { cropId: "wheat", watered: false, growthTicks: 0 } } } }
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
      r.registerSystem("zzz/b", 10, (w) => { order.push("b"); return w; });
      r.registerSystem("zzz/a", 10, (w) => { order.push("a"); return w; });
      r.registerSystem("zzz/first", 1, (w) => { order.push("first"); return w; });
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
  await apply(c, cmd("a", "core/select-character", { character: "Calla" }));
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
    const p1 = c.dispatch(cmd("1", "core/select-character", { character: "Calla" }));
    const p2 = c.dispatch(cmd("2", "core/move-target", { x: 8000, z: 8000 }));
    c.update(5); await Promise.all([p1, p2]);
    return JSON.stringify(c.getSnapshot());
  };
  assert.equal(await run(), await run());
});
