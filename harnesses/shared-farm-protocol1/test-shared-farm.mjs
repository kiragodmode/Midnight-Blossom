import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {initialize,migrateCore1,validateSharedWorld,digest,advanceWorldOne,moveOne} from './src/shared-farm-server-model.mjs';
const read=name=>JSON.parse(fs.readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8'));
const raw=fs.readFileSync(new URL('./fixtures/legacy-populated-v1.json',import.meta.url),'utf8'),core1=read('expected-migrated-v2.json');
const owner='fixture-owner',worldId='agriculture',generation='1';
const authSessions=[{token:'fixture-token-A',userId:owner,authSessionId:'auth-A'},{token:'fixture-token-B',userId:owner,authSessionId:'auth-B'},{token:'fixture-token-C',userId:owner,authSessionId:'auth-C'},{token:'fixture-token-outsider',userId:'other-owner',authSessionId:'auth-outside'}];
const A=authSessions[0].token,B=authSessions[1].token,C=authSessions[2].token,O=authSessions[3].token;
const traces=[];let groups=0;const check=label=>{groups++;console.log('PASS:',label)};
function create({source=core1,start=1000,hotTailLimit=64,extra={}}={}){
 let clock=start;const proof={phase:'ACTIVE',oldV1WriteBarrierVerified:true,worldGeneration:generation,sourceRevision:17,rawBackup:raw,rawBackupSha:createHash('sha256').update(raw).digest('hex'),sourceDigest:digest(JSON.parse(raw)),sourceCore1Snapshot:source,sourceCore1Digest:digest(source),sourceCore1StorageRevision:source.storageRevision};
 const args={ownerUserId:owner,worldId,worldGeneration:generation,snapshot:migrateCore1(source),legacyProof:proof,authSessions,hotTailLimit,nowMs:()=>clock,...extra};
 const server=initialize(args);return {server,setTime:ms=>clock=ms,args};
}
const req=(op,playSessionId,extra={})=>({op,protocolVersion:1,playSessionId,worldGeneration:generation,...extra});
function call(s,token,r,options={},validRequest=true){const result=s.call(token,r,options);traces.push({request:r,response:result,validRequest});return result;}
function open(s,token,id){const r=call(s,token,{op:'session/open',protocolVersion:1,worldId,requestId:id});assert.equal(r.kind,'opened');return r.playSessionId;}
function claim(s,token,p,slot,id){return call(s,token,req('character/claim',p,{slot,requestId:id}));}
function fence(s,token,p,op,slot,epoch,extra={}){return call(s,token,req(op,p,{slot,leaseEpoch:epoch,...extra}));}
const command=(p,epoch,seq,id,actorId,type,payload,expectedCommandRevision)=>req('world/command',p,{leaseEpoch:epoch,clientSequence:seq,command:{id,worldId,actorId,type,payload,...(expectedCommandRevision===undefined?{}:{expectedCommandRevision})}});
const code=(r,k,c)=>{assert.equal(r.kind,k);assert.equal(r.code,c);};
const accepted=r=>{assert.equal(r.kind,'committed');assert.equal(r.receipt.status,'accepted');return r;};
const settle=(s,token,r,max=8)=>{let result,calls=0;do{result=call(s,token,r);calls++;assert.ok(calls<=max,'bounded catchup not settled');}while(result.kind==='retryable'&&result.code==='AUTHORITY_BUSY');return {result,calls};};
const sync=(s,token,p,seq=0)=>req('world/sync',p,{afterEventSequence:seq});
// Exact normative Core1->Core2 migration with both preserved targets.
const old=read('v021/v2-core1-targets.json'),shared=read('v021/expected-core2.json');
assert.deepEqual(migrateCore1(old),shared);validateSharedWorld(shared);assert.equal(shared.modules.core.data.activeCharacter,undefined);
const {args}=create({source:old});assert.throws(()=>initialize({...args,legacyProof:{...args.legacyProof,oldV1WriteBarrierVerified:false}}));
assert.throws(()=>initialize({...args,legacyProof:{...args.legacyProof,sourceCore1Digest:'0'.repeat(64)}}));
assert.throws(()=>initialize({...args,snapshot:{...args.snapshot,worldId:'other'}}));
assert.throws(()=>initialize({...args,memberUserIds:['other-owner']}));
assert.throws(()=>initialize({...args,worldGeneration:'9223372036854775808'}));
check('exact Core namespace2 migration preserves both targets; wrong proof, other owner, oversized generation fail closed');
let f=create(),s=f.server;
const pa=open(s,A,'open-a');assert.equal(s.data.playSessions.get(pa).authSessionId,'auth-A');assert.notEqual(pa,'auth-A');
assert.equal(s.data.world.storageRevision,0); // open control-only record
assert.equal(open(s,A,'open-a'),pa);assert.equal(s.data.playSessions.size,1);
const pb=open(s,B,'open-b'),pc=open(s,C,'open-c');
code(call(s,O,{op:'session/open',protocolVersion:1,worldId,requestId:'outsider'}),'fatal','UNAUTHORIZED');
const before=s.data.playSessions.size;
code(call(s,A,{op:'session/open',protocolVersion:1,worldId,requestId:'spoof',ownerUserId:'other-owner'},{},false),'fatal','INVALID_PAYLOAD');
assert.equal(s.data.playSessions.size,before);
let view=call(s,A,req('character/available',pa));assert.deepEqual(view.slots,[{slot:0,characterId:'ren',available:true,ownedByThisSession:false},{slot:1,characterId:'calla',available:true,ownedByThisSession:false}]);
check('owner-only verified auth distinct from play sessions; exact open replay, no auto-claim or client owner spoof');
const ca=claim(s,A,pa,0,'claim-ren');assert.equal(ca.kind,'claimed');assert.equal(ca.leaseEpoch,'1');assert.equal(ca.expiresAtServerMs,31000);
for(let i=0;i<99;i++){const result=claim(s,B,pb,0,'racer-'+i);code(result,'conflict','CHARACTER_BUSY');}
assert.equal(s.data.slots[0].holder.playSessionId,pa);assert.equal(s.data.slots[0].epoch,'1');
assert.deepEqual(claim(s,A,pa,0,'claim-ren'),ca);
code(claim(s,A,pa,1,'same-session-other'),'conflict','SESSION_ALREADY_CLAIMED');
const pa2=open(s,A,'open-a2');code(claim(s,A,pa2,1,'same-auth-other'),'conflict','SESSION_ALREADY_CLAIMED');
const cb=claim(s,B,pb,1,'claim-calla');assert.equal(cb.kind,'claimed');
code(claim(s,C,pc,0,'third'),'conflict','CHARACTER_BUSY');code(claim(s,C,pc,1,'third2'),'conflict','CHARACTER_BUSY');
code(claim(s,C,pc,2,'third-slot'),'fatal','INVALID_PAYLOAD'); // invalid transport, schema validator should skip
traces.at(-1).validRequest=false;
code(claim(s,A,pa,1,'claim-ren'),'conflict','REQUEST_ID_REUSE');
code(call(s,B,req('character/available',pa)),'fatal','UNAUTHORIZED');
check('100 serialized claim contenders one winner; distinct slots both succeed; one slot per play/auth session; third/no forged ownership; exact claim replay');
f.setTime(11000);
const heartbeat=settle(s,A,req('character/heartbeat',pa,{slot:0,leaseEpoch:ca.leaseEpoch}));assert.equal(heartbeat.calls,2);assert.equal(heartbeat.result.kind,'renewed');assert.equal(heartbeat.result.expiresAtServerMs,41000);assert.equal(s.data.world.tick,446);
const resume=fence(s,A,pa,'character/resume',0,ca.leaseEpoch);assert.equal(resume.kind,'resumed');assert.equal(resume.expiresAtServerMs,41000);
const released=fence(s,A,pa,'character/release',0,ca.leaseEpoch,{requestId:'release-ren'});assert.equal(released.kind,'released');assert.equal(s.data.slots[0].epoch,'2');assert.equal(s.data.clock.running,true);assert.equal(s.data.clock.activeUntilMs,31000);
assert.deepEqual(fence(s,A,pa,'character/release',0,ca.leaseEpoch,{requestId:'release-ren'}),released);
code(fence(s,A,pa,'character/heartbeat',0,ca.leaseEpoch),'conflict','STALE_LEASE');
const reclaimed=claim(s,A,pa,0,'reclaim-ren');assert.equal(reclaimed.kind,'claimed');assert.equal(reclaimed.leaseEpoch,'3');
code(fence(s,A,pa,'character/release',0,ca.leaseEpoch,{requestId:'old-release'}),'conflict','STALE_LEASE');
assert.equal(s.data.slots[0].holder.playSessionId,pa);
assert.deepEqual(fence(s,A,pa,'character/release',0,ca.leaseEpoch,{requestId:'release-ren'}),released);assert.equal(s.data.slots[0].holder.playSessionId,pa);
check('heartbeat at 10s bounded continuation, resumes exact current lease, release increments epoch and leaves other participant active, reclaim increments fence');
const r1=command(pa,reclaimed.leaseEpoch,1,'move-ren','ren','core/move',{x:2500,z:7375});
const r2=command(pb,cb.leaseEpoch,1,'move-calla','calla','core/move',{x:4505,z:8100});
let a1=accepted(call(s,A,r1)),a2=accepted(call(s,B,r2));assert.equal(a1.receipt.appliedTick,446);assert.equal(a2.receipt.appliedTick,446);assert.equal(a2.eventSequence,a1.eventSequence+1);
assert.deepEqual(s.data.world.modules.core.data.movementTargets,{ren:{x:2500,z:7375},calla:{x:4505,z:8100}});
code(call(s,B,r1),'fatal','UNAUTHORIZED');
code(call(s,A,command(pa,reclaimed.leaseEpoch,2,'forged','calla','core/move',{x:100,z:100})),'fatal','UNAUTHORIZED');
const malformed=command(pa,reclaimed.leaseEpoch,2,'valid-later','ren','agriculture/buy-seeds',{quantity:1});
code(call(s,A,malformed,{},false),'fatal','INVALID_PAYLOAD');assert.equal(s.data.archive.has('valid-later'),false);
const purchase=accepted(call(s,A,command(pa,reclaimed.leaseEpoch,2,'valid-later','ren','agriculture/buy-seeds',{quantity:5})));assert.equal(purchase.receipt.commandRevision,3);
const stale=call(s,A,command(pa,reclaimed.leaseEpoch,3,'stale-precondition','ren','agriculture/buy-seeds',{quantity:5},0));
assert.equal(stale.kind,'committed');assert.equal(stale.receipt.status,'rejected');assert.equal(stale.receipt.errorCode,'STALE_REVISION');assert.equal(stale.receipt.commandRevision,3);
code(call(s,A,command(pa,reclaimed.leaseEpoch,5,'skip-seq','ren','core/move',{x:2500,z:7375})),'conflict','STALE_CLIENT_SEQUENCE');assert.equal(s.data.archive.has('skip-seq'),false);
assert.deepEqual(call(s,A,r1),{...a1,kind:'duplicate'});
code(call(s,A,{...r1,command:{...r1.command,payload:{x:999,z:999}}}),'conflict','COMMAND_ID_REUSE');
check('server-derived actors and optional preconditions, same-tick FIFO model, malformed ID unpoisoned, durable admitted rejection, strict client sequence and exact receipt retry');
const beforeCrash=structuredClone(s.data),crashReq=command(pa,reclaimed.leaseEpoch,4,'crash-buy','ren','agriculture/buy-seeds',{quantity:5});
for(const phase of ['commandStateWritten','commandReceiptWritten','checkpointWritten','beforeCommit']){
 const lost=call(s,A,crashReq,{crashAt:phase});code(lost,'retryable','TRANSACTION_ABORTED');assert.deepEqual(s.data,beforeCrash);
}
const afterCrash=accepted(call(s,A,crashReq));assert.equal(afterCrash.eventSequence,beforeCrash.eventSequence+1);assert.deepEqual(call(s,A,crashReq),{...afterCrash,kind:'duplicate'});
check('command state+event+receipt+checkpoint transaction rolls back at all four injected boundaries; retry once');
const oldTick=s.data.world.tick;
f.setTime(11049);let snap=call(s,A,sync(s,A,pa));assert.equal(snap.kind,'snapshot');assert.equal(snap.snapshot.tick,oldTick);
f.setTime(11050);snap=call(s,A,sync(s,A,pa));assert.equal(snap.snapshot.tick,oldTick+1);
assert.equal(snap.snapshot.modules.core.data.positions.ren.x,2260);assert.equal(snap.snapshot.modules.core.data.positions.calla.x,4370);
assert.equal(s.data.pendingTickRows,0);assert.equal(s.data.eventSequence,afterCrash.eventSequence);
const unchanged=structuredClone(s.data.world);snap=call(s,A,sync(s,A,pa));assert.deepEqual(snap.snapshot,unchanged);
check('49/50ms native clock model boundary, actor-aware 135-subunit motion, repeated same-time sync cannot double advance, no routine tick journal');
f.setTime(12000);const onlyBRelease=fence(s,A,pa,'character/release',0,reclaimed.leaseEpoch,{requestId:'suspend-a'});assert.equal(onlyBRelease.kind,'released');assert.equal(s.data.clock.running,true);assert.equal(s.data.clock.activeUntilMs,31000);
const pre=s.data.world.tick;f.setTime(12100);const otherContinues=call(s,B,sync(s,B,pb));assert.equal(otherContinues.snapshot.tick,pre+2);
code(call(s,A,command(pa,reclaimed.leaseEpoch,5,'offline-write','ren','core/move',{x:9000,z:9000})),'conflict','STALE_LEASE');
assert.equal(s.data.archive.has('offline-write'),false);
check('one device release/suspension cannot pause second; stale/offline shared writer denied, read-only sync allowed');
let f2=create(),s2=f2.server,p2=open(s2,A,'far-open'),cl2=claim(s2,A,p2,0,'far-claim');
f2.setTime(31000);code(fence(s2,A,p2,'character/heartbeat',0,cl2.leaseEpoch),'conflict','STALE_LEASE');
f2.setTime(1000000);const catchup=settle(s2,A,sync(s2,A,p2));assert.equal(catchup.calls,6);assert.equal(catchup.result.snapshot.tick,246+600);assert.equal(catchup.result.clock.running,false);assert.equal(s2.data.archive.size,0);assert.equal(s2.data.pendingTickRows,0);assert.equal(s2.data.checkpoints.length,2);
f2.setTime(2000000);const still=call(s2,A,sync(s2,A,p2));assert.equal(still.snapshot.tick,846);
const newLease=claim(s2,A,p2,0,'fresh-claim');assert.equal(newLease.kind,'claimed');assert.equal(newLease.leaseEpoch,'2');
assert.equal(s2.data.clock.anchorServerTimeMs,2000000);assert.equal(s2.data.world.tick,846);
f2.setTime(2000049);assert.equal(call(s2,A,sync(s2,A,p2)).snapshot.tick,846);
f2.setTime(2000050);assert.equal(call(s2,A,sync(s2,A,p2)).snapshot.tick,847);
const clockBefore=structuredClone(s2.data);f2.setTime(2000049);code(call(s2,A,sync(s2,A,p2)),'retryable','AUTHORITY_BUSY');assert.deepEqual(s2.data,clockBefore);
check('exact expiry, six <=100-tick continuation batches max600 grace, idle gap never advanced, new claim reanchors, backwards trusted clock refuses');
let f3=create({hotTailLimit:3}),s3=f3.server,p3=open(s3,A,'tail-open'),cl3=claim(s3,A,p3,0,'tail-claim'),first;
for(let i=1;i<=6;i++){const r=accepted(call(s3,A,command(p3,cl3.leaseEpoch,i,'tail'+i,'ren','agriculture/buy-seeds',{quantity:5})));if(i===1)first=r;}
assert.equal(s3.data.hotEvents.length,3);assert.equal(s3.data.checkpoints.length,2);assert.equal(s3.data.archive.size,6);assert.equal(s3.data.pendingTickRows,0);
const missingTail=call(s3,A,sync(s3,A,p3,1));assert.equal(missingTail.kind,'snapshot');
const tail=call(s3,A,sync(s3,A,p3,3));assert.equal(tail.kind,'events');assert.deepEqual(tail.events.map(e=>e.eventSequence),[4,5,6]);
assert.equal(tail.events[0].actorId,'ren');assert.equal(Object.hasOwn(tail.events[0],'playSessionId'),false);
f3.setTime(40000);
const archived=call(s3,A,req('world/receipt',p3,{commandId:'tail1'}));assert.deepEqual(archived,{...first,kind:'duplicate'});
const p4=settle(s3,B,{op:'session/open',protocolVersion:1,worldId,requestId:'new-tail-open'}).result.playSessionId;
code(call(s3,B,req('world/receipt',p4,{commandId:'tail1'})),'fatal','UNAUTHORIZED');
assert.equal(s3.data.archive.size,6);
check('bounded verified hot tail plus two checkpoints; gap returns snapshot, contiguous sync events, expired authentic exact receipt readback and other auth denied');
const oldEpoch='9007199254740992';let f4=create(),s4=f4.server,p5=open(s4,A,'big-open');s4.data.slots[0].epoch=oldEpoch;
const big=claim(s4,A,p5,0,'big-claim');assert.equal(big.leaseEpoch,'9007199254740993');
const bigRelease=fence(s4,A,p5,'character/release',0,big.leaseEpoch,{requestId:'big-release'});assert.equal(bigRelease.kind,'released');assert.equal(s4.data.slots[0].epoch,'9007199254740994');
const nextBig=claim(s4,A,p5,0,'big-next');assert.equal(nextBig.leaseEpoch,'9007199254740995');
code(fence(s4,A,p5,'character/heartbeat',0,'9007199254740993'),'conflict','STALE_LEASE');
code(fence(s4,A,p5,'character/heartbeat',0,'01'),'fatal','INVALID_PAYLOAD');traces.at(-1).validRequest=false;
check('decimal epoch precision above JS safe integer; release and reclaim monotonic, stale and malformed epochs denied');
let f5=create(),s5=f5.server,p6=open(s5,A,'claim-crash-open');const cc=structuredClone(s5.data);
for(const phase of ['leaseWritten','controlReceiptWritten','checkpointWritten','beforeCommit']){
 const result=call(s5,A,req('character/claim',p6,{slot:0,requestId:'claim-crash'}),{crashAt:phase});code(result,'retryable','TRANSACTION_ABORTED');assert.deepEqual(s5.data,cc);
}
assert.equal(claim(s5,A,p6,0,'claim-crash').kind,'claimed');
const damaged=s5.data.checkpoints[0];damaged.stateHash='0'.repeat(64);
code(call(s5,A,sync(s5,A,p6)),'fatal','WORLD_HELD');
check('claim lease/receipt/checkpoint crash rollback; corrupt retained checkpoint fails closed');
let f6=create(),s6=f6.server,p7=open(s6,A,'busy-open'),cl7=claim(s6,A,p7,0,'busy-claim');
f6.setTime(11250);const pendingCommand=command(p7,cl7.leaseEpoch,1,'advance-command','ren','core/move',{x:2500,z:7375});
code(call(s6,A,pendingCommand),'retryable','AUTHORITY_BUSY');assert.equal(s6.data.world.tick,346);assert.equal(s6.data.eventSequence,0);assert.equal(s6.data.archive.size,0);assert.equal(s6.data.playSessions.get(p7).lastClientSequence,0);
code(call(s6,A,pendingCommand),'retryable','AUTHORITY_BUSY');assert.equal(s6.data.world.tick,446);assert.equal(s6.data.archive.size,0);
const settled=accepted(call(s6,A,pendingCommand));assert.equal(settled.receipt.appliedTick,451);assert.equal(s6.data.eventSequence,1);assert.deepEqual(call(s6,A,pendingCommand),{...settled,kind:'duplicate'});
check('command waits for authoritative bounded target; no admission or sequence consumption during continuation, exact retry after settled');
const released7=fence(s6,A,p7,'character/release',0,cl7.leaseEpoch,{requestId:'change-slot-release'});assert.equal(released7.kind,'released');
const changedSlot=claim(s6,A,p7,1,'claim-calla-after-release');assert.equal(changedSlot.kind,'claimed');
assert.deepEqual(call(s6,A,pendingCommand),{...settled,kind:'duplicate'});
code(call(s6,A,command(p7,changedSlot.leaseEpoch,2,'old-actor-new','ren','core/move',{x:2500,z:7375})),'fatal','UNAUTHORIZED');
assert.equal(accepted(call(s6,A,command(p7,changedSlot.leaseEpoch,2,'new-actor','calla','core/move',{x:4505,z:8100}))).receipt.status,'accepted');
check('reclaim other slot changes new authority but original authenticated play-session historical receipt remains exact');
let f7=create(),s7=f7.server,p8=open(s7,A,'max-epoch-open');s7.data.slots[0].epoch='9223372036854775807';
const maxBefore=structuredClone(s7.data);code(claim(s7,A,p8,0,'overflow-epoch'),'fatal','WORLD_HELD');assert.deepEqual(s7.data,maxBefore);
check('signed-bigint max lease epoch overflow fails closed with no authority mutation');
fs.writeFileSync(new URL('./WIRE-TRANSCRIPTS.json',import.meta.url),JSON.stringify(traces,null,2));
console.log('All '+groups+' pure server-reference groups passed. 100 sequential serialized contender model, NOT concurrent production DB/auth/SQL/native browser.');
