import assert from "node:assert";
import * as I from "./interface.js";
let n=0; const t=(name,fn)=>{fn();n++;console.log("ok",name)};
const world={schemaVersion:2,worldId:"w1",tick:300,modules:{core:{version:1,data:{activeCharacter:"Ren",positions:{Ren:{x:1000,z:1000}},movementTargets:{}}},agriculture:{version:1,data:{inventory:{wheat_seed:5,wheat:2},economy:{coins:15},plots:{},harvests:0}}}};
t("manifest apiVersion 0.2",()=>{assert.equal(I.manifest.apiVersion,"0.2");assert.equal(I.manifest.id,"interface")});
t("all 8 errorCodes mapped",()=>{assert.equal(Object.keys(I.ERROR_MESSAGES).length,8);assert.match(I.errorMessage("INSUFFICIENT_FUNDS"),/coins/)});
t("unknown error fallback",()=>assert.equal(I.errorMessage("X"),"Action rejected."));
t("buildCommand shape+freeze",()=>{const c=I.buildCommand({worldId:"w1",actorId:"Ren",type:"core/move",payload:{x:1,z:2}});assert.ok(c.id);assert.ok(Object.isFrozen(c))});
t("buildCommand rejects bad input",()=>assert.throws(()=>I.buildCommand({type:"x"})));
t("gesture tap/drag/pinch/press",()=>{assert.equal(I.classifyGesture({durationMs:100,distancePx:3}),"tap");assert.equal(I.classifyGesture({durationMs:400,distancePx:60}),"drag");assert.equal(I.classifyGesture({durationMs:100,distancePx:0,pointers:2,scaleDelta:.2}),"pinch");assert.equal(I.classifyGesture({durationMs:600,distancePx:5}),"press")});
t("key move + clamp",()=>{assert.deepEqual(I.keyToMoveTarget("KeyW",{x:1000,z:1000}),{x:1000,z:0});assert.deepEqual(I.keyToMoveTarget("ArrowLeft",{x:0,z:0}),{x:0,z:0});assert.equal(I.keyToMoveTarget("KeyQ",{x:0,z:0}),null)});
t("settings clamp/defaults",()=>{const s=I.validateSettings({textScale:9,touchTargetPx:10,reducedMotion:true});assert.equal(s.textScale,1.6);assert.equal(s.touchTargetPx,40);assert.equal(s.reducedMotion,true);assert.equal(I.validateSettings().textScale,1)});
t("hud model",()=>{const h=I.hudModel(world);assert.equal(h.coins,15);assert.equal(h.character,"Ren");assert.equal(h.inventory[0].label,"Wheat seeds");assert.equal(h.clock,"09:00")});
t("clock tick0=08:00",()=>assert.equal(I.clockLabel(0),"08:00"));
t("save never green when held/conflict/pending/dirty/error",()=>{for(const s of [{held:true},{conflict:true},{pending:true},{dirty:true},{lastError:"quota"}])assert.notEqual(I.saveSyncModel(s).tone,"green");assert.equal(I.saveSyncModel({}).tone,"green")});
t("version gate fail-visible",()=>{assert.equal(I.versionGate(world).ok,true);assert.equal(I.versionGate({...world,schemaVersion:3}).ok,false);assert.equal(I.versionGate(null).ok,false)});
// async receipt machine
const cmd=I.buildCommand({worldId:"w1",actorId:"Ren",type:"agriculture/buy-seeds",payload:{packs:1}});
let phases=[];let st=await I.dispatchWithReceipt({dispatch:async()=>({commandId:cmd.id,status:"accepted",appliedTick:1,commandRevision:1})},cmd,s=>phases.push(s.phase));
assert.deepEqual(phases,["pending","accepted"]);n++;console.log("ok pending->accepted");
st=await I.dispatchWithReceipt({dispatch:async()=>({commandId:cmd.id,status:"rejected",appliedTick:1,commandRevision:0,errorCode:"INSUFFICIENT_FUNDS"})},cmd);
assert.equal(st.phase,"rejected");assert.match(st.message,/coins/);n++;console.log("ok rejected maps errorCode");
let seen=[];st=await I.dispatchWithReceipt({dispatch:async c=>{seen.push(c.id);throw new Error("offline")}},cmd);
assert.equal(st.phase,"unknown");await st.retry().catch(()=>{});assert.ok(seen.every(id=>id===cmd.id));n++;console.log("ok unknown retry reuses same command ID");
// lifecycle: init/dispose no leak, version mismatch throws
let unsub=0;await I.init({getSnapshot:()=>world,subscribe:()=>()=>unsub++,dispatch:async()=>({})});await I.dispose();assert.equal(unsub,1);n++;console.log("ok init/dispose unsubscribes");
await assert.rejects(()=>I.init({getSnapshot:()=>({...world,schemaVersion:9}),subscribe:()=>()=>{},dispatch:async()=>({})}));n++;console.log("ok init rejects incompatible version");
t("command types slash-namespaced (Atlas76 core/move)",()=>{assert.equal(I.COMMAND_TYPES.move,"core/move");assert.equal(I.COMMAND_TYPES.selectCharacter,"core/select-character");assert.ok(Object.values(I.COMMAND_TYPES).every(v=>v.includes("/")))});
t("picker canonical pickTile(camera,screenX,screenY)->{x,z,key}",()=>{let calls=[];const proj={PROJECTION:{kind:"iso"},makeCamera:()=>({}),worldToScreen:()=>({sx:1,sy:2}),screenToWorld:()=>({x:3,z:4}),pickTile:(cam,sx,sy)=>{calls.push(["pick",cam,sx,sy]);return Object.freeze({x:5,z:3,key:"5,3"})}};const pk=I.createPicker(proj);assert.deepEqual(pk.tapToMovePayload({x:9,y:8},{cam:1},{minX:0,maxX:11,minZ:0,maxZ:11}),{x:5000,z:3000});assert.deepEqual(calls[0],["pick",{cam:1},9,8]);assert.equal(pk.pin.commit,"dbd0f68095ae6b6d81b1bcc72cdcc47e9c5c7be1")});
t("picker out-of-bounds null + missing pin fails visibly",()=>{const proj={PROJECTION:{},makeCamera:()=>{},worldToScreen:()=>{},screenToWorld:()=>{},pickTile:()=>({x:99,z:0})};assert.equal(I.createPicker(proj).tapToMovePayload({},{},{minX:0,maxX:11,minZ:0,maxZ:11}),null);assert.throws(()=>I.createPicker(null),/picking disabled/);assert.throws(()=>I.createPicker({PROJECTION:{}}),/missing/)});
let subEvent=null;await I.init({getSnapshot:()=>world,subscribe:(e)=>{subEvent=e;return()=>{}},dispatch:async()=>({})});await I.dispose();assert.equal(subEvent,"state:changed");n++;console.log("ok state:changed event");
t("command IDs opaque + unique (reload-safe, no ui-1 counter)",()=>{const ids=new Set(Array.from({length:200},()=>I.createCommandId()));assert.equal(ids.size,200);assert.ok([...ids].every(id=>/^ui-[0-9a-f-]{16,}$/.test(id)&&id!=="ui-1"))});
t("buildCommand deep-copies+freezes payload (caller mutation cannot change retry)",()=>{const payload={x:1000,nested:{z:2}};const c=I.buildCommand({worldId:"w1",actorId:"Ren",type:"core/move",payload});payload.x=9999;payload.nested.z=99;assert.equal(c.payload.x,1000);assert.equal(c.payload.nested.z,2);assert.ok(Object.isFrozen(c.payload)&&Object.isFrozen(c.payload.nested))});
{ // pending retry survives reload (new store over same storage), cleared on resolve
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createPendingRetryStore(storage);
  const c2=I.buildCommand({worldId:"w1",actorId:"Calla",type:"core/move",payload:{x:3000,z:4000}});
  let st2=await I.dispatchWithReceipt({dispatch:async()=>{throw new Error("offline")}},c2,()=>{},store);
  assert.equal(st2.phase,"unknown");
  const restored=I.createPendingRetryStore(storage).load(); // simulated reload
  assert.equal(restored.id,c2.id);assert.deepEqual(restored.payload,{x:3000,z:4000});assert.ok(Object.isFrozen(restored.payload));
  st2=await I.dispatchWithReceipt({dispatch:async c=>({commandId:c.id,status:"accepted",appliedTick:2,commandRevision:2})},restored,()=>{},store);
  assert.equal(st2.phase,"accepted");assert.equal(store.load(),null);
  n++;console.log("ok pending retry retained across reload, cleared on receipt");
}
t("selector: available-only selectable, busy disabled, mine resumes",()=>{
  const m=I.characterSelectorModel({slots:{ren:{status:"busy"},calla:{status:"available"}}});
  assert.equal(m.options.length,1); // busy slot not shown (pinned v0.2.1)
  assert.deepEqual(m.options.map(o=>[o.id,o.state,o.selectable]),[["calla","available",true]]);
  assert.deepEqual(m.allOptions.map(o=>[o.id,o.state]),[["ren","busy"],["calla","available"]]);
  const r=I.characterSelectorModel({slots:{ren:{status:"mine"},calla:{status:"busy"}}});
  assert.equal(r.options[0].state,"resume");assert.equal(r.options[0].selectable,true);assert.equal(r.banner,"");
  const both=I.characterSelectorModel({slots:{ren:{status:"busy"},calla:{status:"busy"}}});
  assert.equal(both.anySelectable,false);assert.match(both.banner,/in use/);
});
t("selector: offline read-only + pending receipt blocks, preference is hint only",()=>{
  const off=I.characterSelectorModel({slots:{ren:{status:"available"},calla:{status:"available"}},online:false,preferredId:"ren"});
  assert.equal(off.options.length,0);assert.ok(off.allOptions.every(o=>!o.selectable&&o.state==="offline"));assert.equal(off.allOptions[0].preferred,true);
  const pen=I.characterSelectorModel({slots:{ren:{status:"available"},calla:{status:"available"}},pendingReceipt:true});
  assert.equal(pen.options.length,0);assert.ok(pen.allOptions.every(o=>!o.selectable&&o.state==="pending"));
  const hint=I.characterSelectorModel({slots:{ren:{status:"busy"},calla:{status:"available"}},preferredId:"ren"});
  assert.equal(hint.allOptions[0].selectable,false); // preference never overrides busy
  assert.ok(!hint.options.some(o=>o.id==="ren"));
  const unk=I.characterSelectorModel({});assert.equal(unk.options.length,0);assert.ok(unk.allOptions.every(o=>o.state==="unknown"&&!o.selectable));
});
t("character preference store: device-local hint, validates slot ids",()=>{
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createCharacterPreferenceStore(storage);
  assert.equal(store.load(),null);store.save("calla");assert.equal(store.load(),"calla");
  store.save("third");assert.equal(store.load(),"calla");
});
t("v0.2.1 pin + selector from pinned SlotViews fixture shape",()=>{
  assert.equal(I.CONTRACT_COMMIT,"f7f83fea0b81af23217c3999a51cad3c11b957a5");
  assert.equal(I.CONTRACT_VERSION,"0.2.1");assert.equal(I.SHARED_PROTOCOL,1);
  const m=I.characterSelectorModel({slots:[
    {slot:0,characterId:"ren",available:false,ownedByThisSession:true},
    {slot:1,characterId:"calla",available:true,ownedByThisSession:false}]});
  assert.deepEqual(m.options.map(o=>[o.slot,o.id,o.state,o.selectable]),
    [[0,"ren","resume",true],[1,"calla","available",true]]);
  const bad=I.characterSelectorModel({slots:[{slot:0,characterId:"calla",available:true,ownedByThisSession:false}]});
  assert.equal(bad.options.length,0);assert.ok(bad.allOptions.every(o=>o.state==="unknown"&&!o.selectable)); // fail closed
});
t("claim + world/command envelopes match pinned fixture shape, legacy type forbidden",()=>{
  assert.deepEqual(I.buildClaimRequest({playSessionId:"deviceA",worldGeneration:"1",slot:0,requestId:"claim1"}),
    {op:"character/claim",protocolVersion:1,playSessionId:"deviceA",worldGeneration:"1",slot:0,requestId:"claim1"});
  assert.throws(()=>I.buildClaimRequest({playSessionId:"d",worldGeneration:"1",slot:2}));
  const env=I.buildWorldCommand({playSessionId:"deviceA",worldGeneration:"1",leaseEpoch:"2",clientSequence:1,
    command:{id:"cmd1",worldId:"agriculture",actorId:"ren",type:"core/move",payload:{x:2400,z:7375},expectedCommandRevision:0}});
  assert.deepEqual(JSON.parse(JSON.stringify(env)),
    {op:"world/command",protocolVersion:1,playSessionId:"deviceA",worldGeneration:"1",leaseEpoch:"2",clientSequence:1,
     command:{id:"cmd1",worldId:"agriculture",actorId:"ren",type:"core/move",payload:{x:2400,z:7375},expectedCommandRevision:0}});
  assert.ok(Object.isFrozen(env)&&Object.isFrozen(env.command.payload));
  assert.throws(()=>I.buildWorldCommand({playSessionId:"d",worldGeneration:"1",leaseEpoch:"2",clientSequence:1,
    command:{id:"c",worldId:"w",actorId:"ren",type:"core/select-character",payload:{}}}),/normative/);
  assert.throws(()=>I.buildWorldCommand({playSessionId:"d",worldGeneration:"1",leaseEpoch:"2",clientSequence:1,
    command:{id:"c",worldId:"w",actorId:"Ren",type:"core/move",payload:{}}}));
});
t("picker null screen/camera fails closed without calling projection",()=>{
  let called=0;const proj={PROJECTION:{},makeCamera:()=>{},worldToScreen:()=>{},screenToWorld:()=>{},
    pickTile:()=>{called++;return null}};
  const pk=I.createPicker(proj);
  assert.equal(pk.tapToMovePayload(null,{}),null);
  assert.equal(pk.tapToMovePayload({x:1,y:2},null),null);
  assert.equal(called,0);
  assert.equal(pk.tapToMovePayload({x:1,y:2},{}),null); // renderer null = no tile
});
{ // Son259: typed retryable retains pending; per-command store; Core2 HUD
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createPendingRetryStore(storage);
  const a=I.buildCommand({worldId:"w",actorId:"ren",type:"core/move",payload:{x:1,z:2}});
  const b=I.buildCommand({worldId:"w",actorId:"ren",type:"agriculture/plant",payload:{x:1,z:2}});
  let st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"retryable",protocolVersion:1,worldGeneration:"1",code:"AUTHORITY_BUSY"})},a,()=>{},store);
  assert.equal(st.phase,"retryable");assert.equal(store.load(a.id).id,a.id); // retained, not cleared
  store.save(b);assert.equal(store.load(a.id).id,a.id);assert.equal(store.load(b.id).id,b.id); // no global overwrite
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"committed",protocolVersion:1,worldGeneration:"1",receipt:{commandId:a.id,status:"accepted",appliedTick:1,commandRevision:1},eventSequence:1,storageRevision:1})},a,()=>{},store);
  assert.equal(st.phase,"accepted");assert.equal(store.load(a.id),null);assert.equal(store.load(b.id).id,b.id);
  const core2={schemaVersion:2,tick:0,modules:{core:{version:2,data:{positions:{ren:{x:0,z:0},calla:{x:1,z:1}},movementTargets:{}}},agriculture:{version:1,data:{inventory:{},economy:{coins:3}}}}};
  assert.equal(I.hudModel(core2,"calla").character,"calla");
  assert.deepEqual(I.hudModel(core2).characters,["ren","calla"]);
  n++;console.log("ok Son259 retryable-retains + per-command pending + Core2 HUD actor");
}
t("Son259 ID prefix validated, IDs stay opaque 1-64",()=>{
  assert.throws(()=>I.createCommandId("x".repeat(40)),/prefix/);
  assert.throws(()=>I.createCommandId("bad prefix!"),/prefix/);
  assert.throws(()=>I.createCommandId(""),/prefix/);
  const id=I.createCommandId("claim");assert.ok(id.length<=64&&/^claim-[0-9a-f-]{16,}$/.test(id));
});
{ // Son259 namespaced pending: same command ID, different session/world isolated
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const nsA={accountId:"a1",worldId:"w1",worldGeneration:"1",playSessionId:"s1"};
  const nsB={accountId:"a1",worldId:"w1",worldGeneration:"2",playSessionId:"s2"};
  const A=I.createPendingRetryStore(storage,nsA),B=I.createPendingRetryStore(storage,nsB);
  const c={id:"cmd1",worldId:"w1",actorId:"ren",type:"core/move",payload:{x:1,z:2}};
  A.save(c);assert.equal(A.load("cmd1").id,"cmd1");assert.equal(B.load("cmd1"),null);assert.equal(B.loadAll().length,0);
  B.save({...c,payload:{x:9,z:9}});A.clear("cmd1");
  assert.equal(A.load("cmd1"),null);assert.deepEqual(B.load("cmd1").payload,{x:9,z:9});
  assert.throws(()=>I.createPendingRetryStore(storage,{accountId:"a1"}),/namespace/);
  n++;console.log("ok Son259 pending namespace isolation per generation/session");
}
t("Son260 protocol session model fail-closed, granted lease plays",()=>{
  const g=I.protocolSessionModel({claimState:"granted",actorId:"ren",leaseEpoch:"3"});
  assert.deepEqual([g.phase,g.canPlay,g.actorId,g.leaseEpoch],["playing",true,"ren","3"]);
  assert.equal(I.protocolSessionModel({claimState:"granted",actorId:"ren"}).canPlay,false);
  assert.equal(I.protocolSessionModel({claimState:"granted",actorId:"third",leaseEpoch:"1"}).phase,"invalid");
  for(const s of ["denied","expired"]) { const m=I.protocolSessionModel({claimState:s});assert.equal(m.canPlay,false);assert.equal(m.canClaim,true);assert.ok(m.banner); }
  assert.equal(I.protocolSessionModel({claimState:"weird"}).phase,"unknown");
  assert.equal(I.protocolSessionModel({claimState:"granted",actorId:"calla",leaseEpoch:"1",online:false}).canPlay,false);
  assert.equal(I.protocolSessionModel({claimState:"granted",actorId:"calla",leaseEpoch:"1",pendingReceipt:true}).canPlay,false);
});
{ // Son261: committed+rejected receipt is rejected; full envelope outbox
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createPendingRetryStore(storage,{accountId:"a",worldId:"w",worldGeneration:"1",playSessionId:"s"});
  const env=I.buildWorldCommand({playSessionId:"s",worldGeneration:"1",leaseEpoch:"2",clientSequence:7,
    command:{id:"cmd9",worldId:"w",actorId:"ren",type:"core/move",payload:{x:1,z:2},expectedCommandRevision:0}});
  let st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"committed",protocolVersion:1,worldGeneration:"1",receipt:{commandId:"cmd9",status:"rejected",appliedTick:1,commandRevision:0,errorCode:"CONFLICT"},eventSequence:1,storageRevision:1})},env,()=>{},store);
  assert.equal(st.phase,"rejected");assert.equal(store.load("cmd9"),null); // resolved, cleared
  st=await I.dispatchWithReceipt({dispatch:async()=>{throw new Error("offline")}},env,()=>{},store);
  assert.equal(st.phase,"unknown");
  const restored=I.createPendingRetryStore(storage,{accountId:"a",worldId:"w",worldGeneration:"1",playSessionId:"s"}).load("cmd9");
  assert.deepEqual(JSON.parse(JSON.stringify(restored)),JSON.parse(JSON.stringify(env))); // full fence+sequence retained
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"mystery"})},env,()=>{},store);
  assert.equal(st.phase,"unknown");assert.ok(store.load("cmd9")); // unknown kind fail-closed, retained
  n++;console.log("ok Son261 rejected-receipt branch + full-envelope outbox + unknown-kind retained");
}
t("Son261 malformed IDs/payload/slot views fail closed",()=>{
  assert.throws(()=>I.buildCommand({worldId:"w",actorId:"ren",type:"core/move",payload:{x:1},id:"bad id!"}),/opaque/);
  assert.throws(()=>I.buildCommand({worldId:"w",actorId:"ren",type:"core/move",payload:[1,2]}),/payload/);
  assert.throws(()=>I.buildCommand({worldId:"w",actorId:"ren",type:"core/move",payload:{x:NaN}}),/payload/);
  assert.throws(()=>I.buildWorldCommand({playSessionId:"s",worldGeneration:"1",leaseEpoch:"1",clientSequence:0,
    command:{id:"c",worldId:"w",actorId:"ren",type:"core/move",payload:{x:Infinity}}}),/normative/);
  const bad=I.characterSelectorModel({slots:[
    {slot:0,characterId:"ren",available:true,ownedByThisSession:true},
    {slot:1,characterId:"calla",available:true,ownedByThisSession:false}]});
  assert.equal(bad.options.length,0); // inconsistent owned+available fails closed
});
{ // Son265 strict result/storage: fake committed, mismatched duplicate, quota hold
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createPendingRetryStore(storage,{accountId:"a",worldId:"w",worldGeneration:"1",playSessionId:"s"});
  const env=I.buildWorldCommand({playSessionId:"s",worldGeneration:"1",leaseEpoch:"2",clientSequence:8,
    command:{id:"cmd10",worldId:"w",actorId:"ren",type:"core/move",payload:{x:1,z:2}}});
  let st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"committed"})},env,()=>{},store);
  assert.equal(st.phase,"unknown");assert.ok(store.load("cmd10")); // fake committed retained
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"duplicate",protocolVersion:1,worldGeneration:"1",
    receipt:{commandId:"other",status:"accepted",appliedTick:1,commandRevision:1}})},env,()=>{},store);
  assert.equal(st.phase,"unknown");assert.ok(store.load("cmd10")); // mismatched ID retained
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"committed",protocolVersion:1,worldGeneration:"2",
    receipt:{commandId:"cmd10",status:"accepted",appliedTick:1,commandRevision:1}})},env,()=>{},store);
  assert.equal(st.phase,"unknown");assert.ok(store.load("cmd10")); // wrong generation retained
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"committed",protocolVersion:1,worldGeneration:"1",
    fingerprint:"foreign",receipt:{commandId:"cmd10",status:"accepted",appliedTick:1,commandRevision:1}})},env,()=>{},store);
  assert.equal(st.phase,"unknown");assert.ok(store.load("cmd10")); // foreign fingerprint retained
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"duplicate",protocolVersion:1,worldGeneration:"1",
    receipt:{commandId:"cmd10",status:"accepted",appliedTick:1,commandRevision:1},eventSequence:1,storageRevision:1})},env,()=>{},store);
  assert.equal(st.phase,"accepted");assert.equal(store.load("cmd10"),null); // exact duplicate clears
  // quota: setItem throws -> held, dispatch never called
  let sent=0;const quota={getItem:()=>null,setItem:()=>{throw new Error("QuotaExceeded")},removeItem:()=>{}};
  const qstore=I.createPendingRetryStore(quota);
  assert.equal(qstore.save(env),false);
  st=await I.dispatchWithReceipt({dispatch:async()=>{sent++;return{kind:"committed"}}},env,()=>{},qstore);
  assert.equal(st.phase,"held");assert.equal(sent,0);
  n++;console.log("ok Son265 strict receipt identity/fingerprint/generation + quota hold no-send");
}
t("Son265 malformed opaque/decimal + two-owned SlotViews fail closed",()=>{
  for(const bad of ["has space","", "x".repeat(65), "-lead", "a/b", "é"])
    assert.throws(()=>I.buildClaimRequest({playSessionId:bad,worldGeneration:"1",slot:0}),/session/);
  for(const bad of ["01","+1","1.0"," 1","0x1","1e3","99999999999999999999",""])
    assert.throws(()=>I.buildClaimRequest({playSessionId:"s",worldGeneration:bad,slot:0}),/session/);
  assert.throws(()=>I.buildWorldCommand({playSessionId:"s",worldGeneration:"1",leaseEpoch:"2.5",clientSequence:0,
    command:{id:"c",worldId:"w",actorId:"ren",type:"core/move",payload:{}}}),/leaseEpoch/);
  const twoOwned=I.characterSelectorModel({slots:[
    {slot:0,characterId:"ren",available:false,ownedByThisSession:true},
    {slot:1,characterId:"calla",available:false,ownedByThisSession:true}]});
  assert.equal(twoOwned.options.length,0);
  assert.ok(twoOwned.allOptions.every(o=>o.state==="unknown"&&!o.selectable));
  assert.equal(I.protocolSessionModel({claimState:"granted",actorId:"ren",leaseEpoch:"01"}).canPlay,false);
});
{ // Son267/268: exact v0.2.1 command-result schema for shared envelopes
  const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const store=I.createPendingRetryStore(storage,{accountId:"a",worldId:"w",worldGeneration:"1",playSessionId:"s"});
  const env=I.buildWorldCommand({playSessionId:"s",worldGeneration:"1",leaseEpoch:"2",clientSequence:9,
    command:{id:"cmd11",worldId:"w",actorId:"ren",type:"core/move",payload:{x:1,z:2}}});
  const good={kind:"committed",protocolVersion:1,worldGeneration:"1",
    receipt:{commandId:"cmd11",status:"accepted",appliedTick:1,commandRevision:1},
    eventSequence:1,storageRevision:1};
  const malformed=[
    {...good,protocolVersion:undefined},                       // Son267 case1a
    {kind:"committed",receipt:good.receipt,eventSequence:1,storageRevision:1}, // case1b no pv/gen
    {...good,receipt:{commandId:"cmd11",status:"accepted"}},   // case1c receipt metadata missing
    {commandId:"cmd11",status:"accepted",appliedTick:1,commandRevision:1}, // case2 legacy bare
    {...good,eventSequence:undefined},                         // case3a
    {...good,storageRevision:undefined},                       // case3b
    {...good,extra:1},                                         // additionalProperties
    {...good,receipt:{...good.receipt,errorCode:"CONFLICT"}},  // accepted+errorCode
    {...good,receipt:{...good.receipt,status:"rejected"}},     // rejected, no errorCode
    {...good,receipt:{...good.receipt,appliedTick:-1}},
    {...good,eventSequence:1.5},
    {kind:"conflict",protocolVersion:1,worldGeneration:"1",code:"AUTHORITY_BUSY"}, // wrong-kind code
    {kind:"fatal",protocolVersion:1,worldGeneration:"1"},      // missing code
    {kind:"retryable",protocolVersion:1,worldGeneration:"2",code:"TIMEOUT"}, // wrong generation
  ];
  for(const bad of malformed){
    const clean=JSON.parse(JSON.stringify(bad));
    assert.equal(I.validateSharedCommandResult(clean,env),false,JSON.stringify(clean));
    const st=await I.dispatchWithReceipt({dispatch:async()=>clean},env,()=>{},store);
    assert.equal(st.phase,"unknown");assert.ok(store.load("cmd11")); // retained, never cleared
  }
  assert.equal(I.validateSharedCommandResult(good,env),true);
  let st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"retryable",protocolVersion:1,worldGeneration:"1",code:"TIMEOUT"})},env,()=>{},store);
  assert.equal(st.phase,"retryable");assert.ok(store.load("cmd11"));
  st=await I.dispatchWithReceipt({dispatch:async()=>({kind:"conflict",protocolVersion:1,worldGeneration:"1",code:"STALE_LEASE"})},env,()=>{},store);
  assert.equal(st.phase,"rejected");assert.equal(st.errorCode,"STALE_LEASE");assert.equal(store.load("cmd11"),null);
  st=await I.dispatchWithReceipt({dispatch:async()=>good},env,()=>{},store);
  assert.equal(st.phase,"accepted");assert.equal(store.load("cmd11"),null);
  // legacy Core1 non-envelope bare receipt still resolves (explicit legacy path)
  const legacy=I.buildCommand({worldId:"w",actorId:"ren",type:"core/move",payload:{x:1,z:2},id:"leg1"});
  st=await I.dispatchWithReceipt({dispatch:async()=>({commandId:"leg1",status:"accepted",appliedTick:1,commandRevision:1})},legacy,()=>{},store);
  assert.equal(st.phase,"accepted");
  n++;console.log("ok Son267 exact shared command-result schema: 3 malformed classes retained, valid kinds resolve, legacy explicit");
}

// slice11: selection/Move affordance (Son296) — preview before dispatch
{
  const tile={x:3000,z:4000};
  let r=I.selectionIntent({gesture:"tap",tile});
  assert.equal(r.kind,"select");assert.deepEqual(r.selected,tile);
  r=I.selectionIntent({gesture:"tap",tile,selected:tile});
  assert.equal(r.kind,"confirm-move");assert.deepEqual(r.payload,tile);
  r=I.selectionIntent({gesture:"tap",tile:{x:5000,z:4000},selected:tile});
  assert.equal(r.kind,"select");assert.equal(r.selected.x,5000); // re-select, no dispatch
  for(const g of ["drag","pinch","press","two-finger"])
    assert.equal(I.selectionIntent({gesture:g,tile,selected:tile}).kind,"none");
  for(const bad of [null,{x:NaN,z:1},{x:-1,z:1},{x:12001,z:1},{x:1}])
    {const b=I.selectionIntent({gesture:"tap",tile:bad,selected:tile});
     assert.equal(b.kind,"invalid");assert.deepEqual(b.selected,tile);} // selection kept, fail visible
  assert.equal(I.moveControlModel({playing:true}).state,"idle");
  assert.equal(I.moveControlModel({playing:true,selected:tile}).canMove,true);
  assert.equal(I.moveControlModel({playing:true,selected:tile,actor:tile}).state,"already-here");
  assert.equal(I.moveControlModel({playing:true,selected:tile,pending:true}).canMove,false);
  assert.equal(I.moveControlModel({playing:false,selected:tile}).state,"no-lease");
  assert.equal(I.moveControlModel({online:false,playing:true,selected:tile}).state,"offline");
  assert.equal(I.moveControlModel({playing:true,selected:{x:Infinity,z:0}}).state,"idle");
  n++;console.log("ok slice11 selection/Move: tap preview, tap-again confirm, fail-closed states");
}

// slice12: pending-command affordance — double-tap cannot duplicate dispatch
{
  for(const phase of ["pending","unknown","retryable","held","bogus"]){
    const m=I.pendingCommandModel({phase,commandType:"core/move",commandId:"c1"});
    assert.equal(m.canDispatch,false,phase);assert.equal(m.canCancel,false,phase);
    assert.equal(m.commandId,"c1");assert.ok(m.banner.length>0,phase);}
  assert.equal(I.pendingCommandModel({phase:"pending",commandType:"core/move"}).canRetry,false);
  assert.equal(I.pendingCommandModel({phase:"unknown",commandType:"core/move"}).canRetry,true);
  assert.equal(I.pendingCommandModel({phase:"unknown",online:false}).canRetry,false);
  assert.equal(I.pendingCommandModel({phase:"held"}).canRetry,true);
  for(const phase of ["idle","accepted","rejected"])
    assert.equal(I.pendingCommandModel({phase}).canDispatch,true,phase);
  assert.match(I.pendingCommandModel({phase:"pending",commandType:"agriculture/water"}).banner,/Water sent/);
  assert.equal(I.pendingCommandModel({phase:"rejected"}).ariaLive,"assertive");
  assert.equal(I.pendingCommandModel({phase:"idle"}).ariaLive,"off");
  n++;console.log("ok slice12 pending affordance: blocked duplicate, exact-ID retry, terminal re-enable");
}
console.log(`PASS ${n}/${n}`);
