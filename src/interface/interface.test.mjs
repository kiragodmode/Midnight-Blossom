import assert from "node:assert";
import * as I from "./interface.js";
let n=0; const t=(name,fn)=>{fn();n++;console.log("ok",name)};
const world={schemaVersion:2,worldId:"w1",tick:300,modules:{core:{version:1,data:{activeCharacter:"Ren",positions:{Ren:{x:1000,z:1000}},movementTargets:{}}},agriculture:{version:1,data:{inventory:{wheat_seed:5,wheat:2},economy:{coins:15},plots:{},harvests:0}}}};
t("manifest apiVersion 0.2",()=>{assert.equal(I.manifest.apiVersion,"0.2");assert.equal(I.manifest.id,"interface")});
t("all 8 errorCodes mapped",()=>{assert.equal(Object.keys(I.ERROR_MESSAGES).length,8);assert.match(I.errorMessage("INSUFFICIENT_FUNDS"),/coins/)});
t("unknown error fallback",()=>assert.equal(I.errorMessage("X"),"Action rejected."));
t("buildCommand shape+freeze",()=>{const c=I.buildCommand({worldId:"w1",actorId:"Ren",type:"core.move",payload:{x:1,z:2}});assert.ok(c.id);assert.ok(Object.isFrozen(c))});
t("buildCommand rejects bad input",()=>assert.throws(()=>I.buildCommand({type:"x"})));
t("gesture tap/drag/pinch/press",()=>{assert.equal(I.classifyGesture({durationMs:100,distancePx:3}),"tap");assert.equal(I.classifyGesture({durationMs:400,distancePx:60}),"drag");assert.equal(I.classifyGesture({durationMs:100,distancePx:0,pointers:2,scaleDelta:.2}),"pinch");assert.equal(I.classifyGesture({durationMs:600,distancePx:5}),"press")});
t("key move + clamp",()=>{assert.deepEqual(I.keyToMoveTarget("KeyW",{x:1000,z:1000}),{x:1000,z:0});assert.deepEqual(I.keyToMoveTarget("ArrowLeft",{x:0,z:0}),{x:0,z:0});assert.equal(I.keyToMoveTarget("KeyQ",{x:0,z:0}),null)});
t("settings clamp/defaults",()=>{const s=I.validateSettings({textScale:9,touchTargetPx:10,reducedMotion:true});assert.equal(s.textScale,1.6);assert.equal(s.touchTargetPx,40);assert.equal(s.reducedMotion,true);assert.equal(I.validateSettings().textScale,1)});
t("hud model",()=>{const h=I.hudModel(world);assert.equal(h.coins,15);assert.equal(h.character,"Ren");assert.equal(h.inventory[0].label,"Wheat seeds");assert.equal(h.clock,"09:00")});
t("clock tick0=08:00",()=>assert.equal(I.clockLabel(0),"08:00"));
t("save never green when held/conflict/pending/dirty/error",()=>{for(const s of [{held:true},{conflict:true},{pending:true},{dirty:true},{lastError:"quota"}])assert.notEqual(I.saveSyncModel(s).tone,"green");assert.equal(I.saveSyncModel({}).tone,"green")});
t("version gate fail-visible",()=>{assert.equal(I.versionGate(world).ok,true);assert.equal(I.versionGate({...world,schemaVersion:3}).ok,false);assert.equal(I.versionGate(null).ok,false)});
// async receipt machine
const cmd=I.buildCommand({worldId:"w1",actorId:"Ren",type:"agriculture.buySeeds",payload:{packs:1}});
let phases=[];let st=await I.dispatchWithReceipt({dispatch:async()=>({commandId:cmd.id,status:"accepted",appliedTick:1,commandRevision:1})},cmd,s=>phases.push(s.phase));
assert.deepEqual(phases,["pending","accepted"]);n++;console.log("ok pending->accepted");
st=await I.dispatchWithReceipt({dispatch:async()=>({commandId:cmd.id,status:"rejected",appliedTick:1,commandRevision:0,errorCode:"INSUFFICIENT_FUNDS"})},cmd);
assert.equal(st.phase,"rejected");assert.match(st.message,/coins/);n++;console.log("ok rejected maps errorCode");
let seen=[];st=await I.dispatchWithReceipt({dispatch:async c=>{seen.push(c.id);throw new Error("offline")}},cmd);
assert.equal(st.phase,"unknown");await st.retry().catch(()=>{});assert.ok(seen.every(id=>id===cmd.id));n++;console.log("ok unknown retry reuses same command ID");
// lifecycle: init/dispose no leak, version mismatch throws
let unsub=0;await I.init({getSnapshot:()=>world,subscribe:()=>()=>unsub++,dispatch:async()=>({})});await I.dispose();assert.equal(unsub,1);n++;console.log("ok init/dispose unsubscribes");
await assert.rejects(()=>I.init({getSnapshot:()=>({...world,schemaVersion:9}),subscribe:()=>()=>{},dispatch:async()=>({})}));n++;console.log("ok init rejects incompatible version");
console.log(`PASS ${n}/${n}`);
