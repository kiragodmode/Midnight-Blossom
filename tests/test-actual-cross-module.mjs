// MiniVerse actual cross-module adversarial pack (Testing lane, Sable).
// Run from an integrated tree (all lanes present):
//   node tests/test-actual-cross-module.mjs
// Contract basis: v0.2 commit 8a91552328f6fa1735d5f31133b998bcceea21c1.
// Pinned actual sources first exercised 2026-12-29:
//   Core fdd081835d1cc70a6c5245ad67400e96e6b98cba (src/core/core.js)
//   Visuals b4ae03a7d70cadd6abd4d43eb995e460da74847f (src/visuals/visuals.mjs)
//   Agriculture c030b250 (src/agriculture/index.mjs)
//   Interface df2fa89c (src/interface/interface.js)
// Re-pin 2026-12-29 (Son252 sprint): Core b3e703575e6a5ee8bce60dbc244de5c73ae39b25,
//   Visuals ebebf55d, Agriculture c030b250, Interface ff4955be46f2fbeed5d95804188d0381a4df5a97
//   -> 12 passed, 2 failed (initial economy 0/0 vs 240/8; Interface
//   switchCharacter 'core/switch-character' vs normative 'core/select-character').
// Assertions are normative (contract), not characterisation: a FAIL is a
// lane defect to fix, not a test to relax. Exit code 1 while any P0 fails.
import assert from 'node:assert/strict';
import { createCore, initialWorld } from '../src/core/core.js';
import agriculture, {
  createInitialState, validateAgricultureState,
} from '../src/agriculture/index.mjs';
import { createVisualsModule } from '../src/visuals/visuals.mjs';
import { COMMAND_TYPES } from '../src/interface/interface.js';

let passed = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.log('FAIL - ' + name + ': ' + e.message); }
}
const cmd = (id, type, payload, extra = {}) =>
  ({ id, worldId: 'miniverse-local', actorId: 'owner-local', type, payload, ...extra });
const mockCanvas = () => ({
  clientWidth: 800, clientHeight: 600, width: 0, height: 0,
  getContext: () => new Proxy({}, {
    get: (t, k) => {
      if (k in t) return t[k];
      if (k === 'createLinearGradient' || k === 'createRadialGradient')
        return () => ({ addColorStop: () => {} });
      if (k === 'measureText') return () => ({ width: 0 });
      return () => {};
    },
    set: (t, k, v) => { t[k] = v; return true; },
  }),
});
async function bootCoreAg() {
  const core = createCore({
    initialState: { modules: {
      core: { version: 1, data: {
        activeCharacter: 'Ren',
        positions: { Ren: { x: 5000, z: 5000 }, Calla: { x: 6000, z: 5000 } },
        movementTargets: {},
      } },
      agriculture: { version: 1, data: createInitialState() },
    } },
  });
  core.registerModule(agriculture);
  await core.init();
  return core;
}
async function dispatchTick(core, command) {
  const p = core.dispatch(command);
  core.update(1);
  return p;
}

// --- Positive controls (must stay green) ------------------------------------
await check('core/select-character valid payload accepted, appliedTick = tick at dispatch', async () => {
  const core = await bootCoreAg();
  const receipt = await dispatchTick(core, cmd('sel-1', 'core/select-character', { character: 'Calla' }));
  assert.equal(receipt.status, 'accepted');
  assert.equal(receipt.appliedTick, 0);
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Calla');
  assert.equal(core.getSnapshot().tick, 1);
});
await check('duplicate exact command returns stored receipt, applies once', async () => {
  const core = await bootCoreAg();
  const c = cmd('dup-1', 'core/select-character', { character: 'Calla' });
  const first = await dispatchTick(core, c);
  const second = await core.dispatch({ ...c, payload: { ...c.payload } });
  assert.deepEqual(second, first);
  assert.equal(core.getSnapshot().commandRevision, 1);
});
await check('stale expectedCommandRevision rejected STALE_REVISION, no state change', async () => {
  const core = await bootCoreAg();
  const receipt = await dispatchTick(core,
    cmd('stale-1', 'core/select-character', { character: 'Calla' }, { expectedCommandRevision: 7 }));
  assert.equal(receipt.status, 'rejected');
  assert.equal(receipt.errorCode, 'STALE_REVISION');
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Ren');
});

// --- P0 seam assertions (Son247/248) ----------------------------------------
await check('normative core/move accepted (not only core/move-target)', async () => {
  const core = await bootCoreAg();
  const receipt = await dispatchTick(core, cmd('move-1', 'core/move', { x: 9000, z: 3000 }));
  assert.equal(receipt.status, 'accepted', 'core/move receipt: ' + JSON.stringify(receipt));
});
await check('extra payload property rejected INVALID_PAYLOAD (additionalProperties:false)', async () => {
  const core = await bootCoreAg();
  const receipt = await dispatchTick(core,
    cmd('extra-1', 'core/select-character', { character: 'Calla', extra: true }));
  assert.equal(receipt.status, 'rejected');
  assert.equal(receipt.errorCode, 'INVALID_PAYLOAD');
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Ren');
});
await check('agriculture/plant through Core accepted; only agriculture namespace changes', async () => {
  const core = await bootCoreAg();
  const before = core.getSnapshot();
  const receipt = await dispatchTick(core,
    cmd('plant-1', 'agriculture/plant', { tileId: '3,3', cropId: 'wheat' }));
  assert.equal(receipt.status, 'accepted', 'plant receipt: ' + JSON.stringify(receipt));
  const after = core.getSnapshot();
  assert.equal(after.modules.agriculture.data.plots['3,3'].cropId, 'wheat');
  assert.equal(after.modules.agriculture.data.inventory.wheat_seed,
    before.modules.agriculture.data.inventory.wheat_seed - 1);
  assert.deepEqual(after.modules.core, before.modules.core);
});
await check('agriculture growth system advances watered wheat one tick per Core tick', async () => {
  const core = await bootCoreAg();
  await dispatchTick(core, cmd('plant-2', 'agriculture/plant', { tileId: '3,3', cropId: 'wheat' }));
  await dispatchTick(core, cmd('water-2', 'agriculture/water', { tileId: '3,3' }));
  const g0 = core.getSnapshot().modules.agriculture.data.plots['3,3'].growthTicks;
  core.update(5); // MAX_TICKS_PER_FRAME
  const g1 = core.getSnapshot().modules.agriculture.data.plots['3,3'].growthTicks;
  assert.equal(g1 - g0, 5, `growth ${g0} -> ${g1}`);
});
await check('handler cannot replace another namespace via full-state return', async () => {
  const core = createCore();
  core.registerModule({
    manifest: { id: 'probe', version: '0.2.0', apiVersion: '0.2', dependencies: {}, stateNamespace: 'probe' },
    register(registry) {
      registry.registerCommand('probe/steal', {}, (world) => {
        const next = JSON.parse(JSON.stringify(world));
        next.modules.core.data.activeCharacter = 'Calla';
        return { ok: true, state: next };
      });
    },
    init: async () => {}, dispose: async () => {},
  });
  await core.init();
  const receipt = await dispatchTick(core, cmd('steal-1', 'probe/steal', {}));
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Ren',
    'probe mutated core namespace, receipt: ' + JSON.stringify(receipt));
});
await check('handler receives only its owned namespace, not the full world', async () => {
  let seen = null;
  const core = await (async () => {
    const base = initialWorld();
    const c = createCore({ initialState: { modules: { ...base.modules,
      agriculture: { version: 1, data: createInitialState() } } } });
    c.registerModule({
      manifest: agriculture.manifest,
      register(registry) {
        agriculture.register({
          ...registry,
          registerCommand: (type, schema, handler) =>
            registry.registerCommand(type, schema, (owned, payload, snap) => {
              seen = owned;
              return handler(owned, payload, snap);
            }),
        });
      },
      init: agriculture.init, dispose: agriculture.dispose,
    });
    await c.init();
    return c;
  })();
  const receipt = await dispatchTick(core,
    cmd('peek-1', 'agriculture/plant', { tileId: '3,3', cropId: 'wheat' }));
  assert.equal(receipt.status, 'accepted', 'plant receipt: ' + JSON.stringify(receipt));
  assert.ok(seen && !('worldId' in seen) && !('modules' in seen) && 'plots' in seen,
    'handler saw keys: ' + Object.keys(seen ?? {}).join(','));
});
await check('registered renderer is invoked after a tick', async () => {
  const core = createCore();
  let calls = 0;
  core.registerModule({
    manifest: { id: 'probe', version: '0.2.0', apiVersion: '0.2', dependencies: {}, stateNamespace: 'probe' },
    register(registry) { registry.registerRenderer('probe/main', () => { calls++; }); },
    init: async () => {}, dispose: async () => {},
  });
  await core.init();
  core.update(1);
  assert.ok(calls > 0, 'renderer calls after update(1): ' + calls);
});
await check('Core + Visuals boot together (renderer id in own namespace)', async () => {
  const core = createCore();
  core.registerModule(createVisualsModule(mockCanvas()));
  await core.init();
  core.update(1);
});
await check('initialWorld agriculture namespace is contract-valid (18 plots, normative economy)', () => {
  const world = initialWorld();
  assert.equal(validateAgricultureState(world.modules.agriculture.data), true,
    'agriculture initial: ' + JSON.stringify(world.modules.agriculture.data).slice(0, 200));
  assert.deepEqual(world.modules.agriculture.data, createInitialState());
});
await check('malformed / future-schema hydration fails closed at boot', async () => {
  assert.throws(() => createCore({ initialState: { schemaVersion: 99 } }));
  assert.throws(() => createCore({
    initialState: { modules: { core: { version: 1, data: { bogus: true } },
      agriculture: { version: 1, data: { bogus: true } } } },
  }));
});
await check('Interface COMMAND_TYPES use normative slash command names', () => {
  assert.deepEqual({ ...COMMAND_TYPES }, {
    move: 'core/move',
    switchCharacter: 'core/select-character',
    plant: 'agriculture/plant',
    water: 'agriculture/water',
    harvest: 'agriculture/harvest',
    buySeeds: 'agriculture/buy-seeds',
    sellWheat: 'agriculture/sell-wheat',
  });
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log(failures.map(f => ' - ' + f).join('\n')); process.exit(1); }
