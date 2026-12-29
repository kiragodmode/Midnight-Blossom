import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
import {TransactionalWorldStore,DB_NAME} from '../src/cloud/transactional-adapter.mjs';
import {MockIDB,MockLocks,MockKeyRange} from './mock-idb.mjs';
globalThis.IDBKeyRange=MockKeyRange;
const raw=fs.readFileSync(new URL('./fixtures/miniverse-v02/legacy-populated-v1.json',import.meta.url),'utf8');
const factory=new MockIDB(),locks=new MockLocks(),scope='mock-project:owner',worldId='agriculture';
const open=(extra={})=>TransactionalWorldStore.open({accountScope:scope,worldId,indexedDB:factory,locks,crypto:webcrypto,...extra});
const check=label=>console.log('PASS:',label),copy=structuredClone;
const command=(id,type,payload,revision)=>({id,worldId,actorId:'owner',type,payload,expectedCommandRevision:revision});
const applyCmd=(cur,cmd)=>{const next=copy(cur.snapshot),a=next.modules.agriculture.data,c=next.modules.core.data;
 if(cmd.type==='agriculture/buy-seeds'){a.inventory.wheat_seed+=5;a.economy.coins-=15;}
 if(cmd.type==='core/move')c.movementTargets[c.activeCharacter]={x:cmd.payload.x,z:cmd.payload.z};
 next.commandRevision++;
 return {command:cmd,receipt:{commandId:cmd.id,status:'accepted',appliedTick:next.tick,commandRevision:next.commandRevision},snapshot:next,expectedLocalRevision:cur.localRevision};
};
// Test fixture follows only horizontal movement here, exact 135 subunits/tick.
// Ratified reference also supports diagonals; independent Core replay covers it.
const advance=s=>{const next=copy(s);next.tick++;for(const p of Object.values(next.modules.agriculture.data.plots))if(p.cropId&&p.watered)p.growthTicks=Math.min(240,p.growthTicks+1);
 const c=next.modules.core.data;for(const [id,t] of Object.entries(c.movementTargets)){const p=c.positions[id];assert.equal(p.z,t.z);if(Math.abs(t.x-p.x)<=135){c.positions[id]=copy(t);delete c.movementTargets[id];}else p.x+=Math.sign(t.x-p.x)*135;}
 return next;};
const tickInput=(cur,id)=>({operationId:id,expectedLocalRevision:cur.localRevision,snapshot:advance(cur.snapshot)});
const expectCode=(promise,code)=>assert.rejects(promise,e=>e.code===code||e.message===code);
let a=await open(),m=await a.migrateLegacy({raw,sourceKey:'miniverse.agriculture.save.v1',sourceStorageRevision:17}),cur=m.current;
assert.equal(cur.snapshot.tick,246);
let cmd=command('buy1','agriculture/buy-seeds',{quantity:5},0),input=applyCmd(cur,cmd);
const postSystems={...input,snapshot:advance(input.snapshot)};
await expectCode(a.commitCommand(postSystems),'INVALID_ACCEPTED_COMMIT');
// Even a spoofed post-system receipt tick cannot bypass the tick-only seam.
await expectCode(a.commitCommand({...postSystems,receipt:{...postSystems.receipt,appliedTick:247}}),'INVALID_ACCEPTED_COMMIT');
assert.equal(await a.receipt('buy1'),null);assert.deepEqual(await a.current(),cur);
let buy=await a.commitCommand(input);cur=buy.current;
assert.equal(buy.receipt.appliedTick,246);assert.equal(cur.snapshot.tick,246);
check('exact Core→Cloud reproduction: command appliedTick 246 vs post-systems tick 247 rejected; appliedTick snapshot accepted unchanged');
assert.equal(cur.receiptCount,1);const initialReceipt=await a.receipt('buy1');
const first=tickInput(cur,'fixed_tick_247'),backend=factory.backend(DB_NAME);
const before=await a.pending();assert.equal(before.length,2);
backend.failStore='pending';backend.failStoreAfter=1; // fail tick marker AFTER world and pending op writes
await assert.rejects(()=>a.commitTick(first),e=>e.name==='QuotaExceededError');
assert.deepEqual(await a.current(),cur);assert.deepEqual(await a.pending(),before);assert.deepEqual(await a.receipt('buy1'),initialReceipt);
check('quota failure after world and tick op writes rolls back tick marker and world');
backend.abortCommit=true;await assert.rejects(()=>a.commitTick(first),e=>e.name==='AbortError');
assert.deepEqual(await a.current(),cur);assert.deepEqual(await a.pending(),before);
check('interruption after all tick writes before commit rolls back');
const tick1=await a.commitTick(first);cur=tick1.current;
assert.equal(cur.snapshot.tick,247);assert.equal(cur.localRevision,2);assert.equal(cur.snapshot.commandRevision,1);assert.equal(cur.snapshot.storageRevision,0);assert.equal(cur.receiptCount,1);assert.deepEqual(await a.receipt('buy1'),initialReceipt);
assert.equal(cur.snapshot.modules.agriculture.data.plots['3,3'].growthTicks,143);assert.equal(cur.snapshot.modules.agriculture.data.plots['4,3'].growthTicks,240);
assert.equal((await a.pending()).length,3);
check('retry after aborted transaction commits one valid fixed tick; command/storage revisions, command receipt and capped growth preserved');
const duplicate=await a.commitTick(first);assert.equal(duplicate.duplicate,true);assert.deepEqual(duplicate.receipt,tick1.receipt);assert.deepEqual(duplicate.current,cur);
const reused={...first,snapshot:copy(first.snapshot)};reused.snapshot.seed=2;
await expectCode(a.commitTick(reused),'TICK_ID_REUSE');
assert.equal((await a.pending()).length,3);
check('same operation ID/fingerprint exact receipt; different payload refuses, no second tick');
const snapshot=copy(cur.snapshot);snapshot.tick=248;const mutate=(id,fn)=>{const x=tickInput(cur,id);fn(x.snapshot);return x;};
await expectCode(a.commitTick(mutate('cmdrev',x=>x.commandRevision++)),'COMMAND_REVISION_MUTATION');
await expectCode(a.commitTick(mutate('storagerev',x=>x.storageRevision++)),'STORAGE_REVISION_MUTATION');
await expectCode(a.commitTick(mutate('regress',x=>x.tick=246)),'INVALID_TICK_ADVANCE');
await expectCode(a.commitTick(mutate('skip',x=>x.tick=249)),'INVALID_TICK_ADVANCE');
await expectCode(a.commitTick(mutate('same',x=>x.tick=247)),'INVALID_TICK_ADVANCE');
await expectCode(a.commitTick({...tickInput(cur,'stale'),expectedLocalRevision:0}),'LOCAL_REVISION_CONFLICT');
await expectCode(a.commitTick(mutate('world',x=>x.worldId='another')),'INVALID_TICK_SCOPE');
await expectCode(a.commitTick(mutate('schema',x=>x.schemaVersion=3)),'INCOMPATIBLE_VERSION');
assert.deepEqual(await a.current(),cur);assert.equal((await a.pending()).length,3);
check('stale local revision, same/regressed/skipped ticks, revision mutations, world mismatch and future schema fail closed');
for(const [id,fn,code] of [
 ['coins',x=>x.modules.agriculture.data.economy.coins++,'TICK_COMMAND_STATE_MUTATION'],
 ['seeds',x=>x.modules.agriculture.data.inventory.wheat_seed++,'TICK_COMMAND_STATE_MUTATION'],
 ['harvests',x=>x.modules.agriculture.data.harvests++,'TICK_COMMAND_STATE_MUTATION'],
 ['select',x=>x.modules.core.data.activeCharacter='Ren','TICK_COMMAND_STATE_MUTATION'],
 ['water',x=>x.modules.agriculture.data.plots['5,3'].watered=true,'TICK_COMMAND_STATE_MUTATION'],
 ['crop',x=>{const p=x.modules.agriculture.data.plots['5,3'];p.cropId=null;p.watered=false;p.growthTicks=0;},'TICK_COMMAND_STATE_MUTATION'],
 ['growth',x=>x.modules.agriculture.data.plots['3,3'].growthTicks--,'TICK_INVALID_GROWTH'],
 ['target',x=>x.modules.core.data.movementTargets.Calla={x:4505,z:8100},'TICK_COMMAND_STATE_MUTATION'],
 ['position',x=>x.modules.core.data.positions.Calla.x++,'TICK_COMMAND_STATE_MUTATION']
])await expectCode(a.commitTick(mutate(id,fn)),code);
assert.deepEqual(await a.current(),cur);
check('receipt-free tick cannot mutate economy, inventory, harvest, character, crop/water, illegal growth, command targets or idle positions');
let move=command('move1','core/move',{x:4505,z:8100},cur.snapshot.commandRevision);
cur=(await a.commitCommand(applyCmd(cur,move))).current;assert.equal(cur.snapshot.tick,247);
const moveReceipt=await a.receipt('move1');
const illegal=tickInput(cur,'early-target-clear');delete illegal.snapshot.modules.core.data.movementTargets.Calla;
await expectCode(a.commitTick(illegal),'TICK_INVALID_TARGET_COMPLETION');
cur=(await a.commitTick(tickInput(cur,'fixed_tick_248'))).current;
assert.equal(cur.snapshot.modules.core.data.positions.Calla.x,4370);
assert.equal(cur.snapshot.modules.core.data.movementTargets.Calla.x,4505);
const arrival=tickInput(cur,'fixed_tick_249'),arrivalResult=await a.commitTick(arrival);cur=arrivalResult.current;
assert.equal(cur.snapshot.modules.core.data.positions.Calla.x,4505);assert.equal(cur.snapshot.modules.core.data.movementTargets.Calla,undefined);assert.deepEqual(await a.receipt('move1'),moveReceipt);
check('fixed-tick movement accepted; premature target removal rejected; arrival clears target without altering command receipt');
const replay=await a.commitTick(first);assert.equal(replay.duplicate,true);assert.deepEqual(replay.receipt,tick1.receipt);assert.deepEqual(replay.current,cur);
check('older tick retry resolves original receipt even after intervening command and later ticks');
const arrivals=await a.pending({limit:100});assert.deepEqual(arrivals.map(p=>p.kind),['migration','command','tick','command','tick','tick']);
assert.deepEqual((await a.pending({afterLocalRevision:2,limit:2})).map(p=>p.kind),['command','tick']);
assert.equal(arrivals.filter(p=>p.kind==='tick-marker').length,0);
check('bounded chronological pending pages include tick ops but exclude private tick-id markers');
const r1=tickInput(cur,'race-a'),r2=tickInput(cur,'race-b');
const race=await Promise.allSettled([a.commitTick(r1),a.commitTick(r2)]);
assert.equal(race.filter(v=>v.status==='fulfilled').length,1);assert.equal(race.filter(v=>v.status==='rejected'&&v.reason.code==='LOCAL_REVISION_CONFLICT').length,1);
cur=await a.current();assert.equal(cur.snapshot.tick,250);assert.equal(cur.receiptCount,2);
check('concurrent local tick contenders serialize; only one local CAS advances');
const same=tickInput(cur,'raced-same-id'),raceSame=await Promise.all([a.commitTick(same),a.commitTick(same)]);
assert.equal(raceSame.filter(x=>x.duplicate===false).length,1);assert.equal(raceSame.filter(x=>x.duplicate===true).length,1);assert.deepEqual(raceSame[0].receipt,raceSame[1].receipt);
cur=await a.current();
check('concurrent identical tick retry commits once and returns exact durable acknowledgement twice');
const lost=tickInput(cur,'ambiguous-local-ack');const acknowledged=await a.commitTick(lost); // caller loses acknowledgement on close/reload
const stale=a;await a.close();await expectCode(stale.commitTick(lost),'STORE_CLOSED');
a=await open();assert.equal(a.mode,'readwrite');const afterReload=await a.commitTick(lost);assert.equal(afterReload.duplicate,true);assert.deepEqual(afterReload.receipt,acknowledged.receipt);
assert.deepEqual(afterReload.current,acknowledged.current);assert.equal((await a.pending()).filter(p=>p.operationId===lost.operationId).length,1);
check('lost local acknowledgement and reload recover exact tick once; stale closed writer refused');
const noLocks=await open({locks:null});await expectCode(noLocks.commitTick(tickInput(afterReload.current,'readonly')),'READ_ONLY');await noLocks.close();
const competing=await open();assert.equal(competing.mode,'readonly');await expectCode(competing.commitTick(tickInput(afterReload.current,'other-tab')),'READ_ONLY');await competing.close();
const other=await open({accountScope:'mock-project:other'});assert.equal(await other.current(),null);assert.deepEqual(await other.pending(),[]);await expectCode(other.commitTick(tickInput(afterReload.current,'ambiguous-local-ack')),'INVALID_LOCAL_RECORD');await other.close();
check('no locks/other active writer fail closed; different account sees no world, markers or queue');
await a.close();
// Close while the asynchronous fingerprint digest is still outstanding.
let digestResolve,digestInput;const delayedCrypto={subtle:{digest:(algorithm,data)=>new Promise(resolve=>{digestResolve=resolve;digestInput=[algorithm,data];})}};
const delayed=await open({crypto:delayedCrypto}),beforeClose=await delayed.current(),inFlight=delayed.commitTick(tickInput(beforeClose,'closing-hash'));
assert.ok(digestResolve);await delayed.close();digestResolve(await webcrypto.subtle.digest(...digestInput));await expectCode(inFlight,'STORE_CLOSED');
const verified=await open();assert.deepEqual(await verified.current(),beforeClose);assert.equal((await verified.pending()).filter(p=>p.operationId==='closing-hash').length,0);await verified.close();
check('writer closed during asynchronous fingerprint digest cannot acquire a late write transaction');
console.log('All tick checkpoint fixtures passed. Native browser IndexedDB/Web Locks NOT exercised.');
