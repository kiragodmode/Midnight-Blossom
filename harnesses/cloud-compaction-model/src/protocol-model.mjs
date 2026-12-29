// SOURCE-ONLY PURE MODEL. No database, network, DDL, authentication, or live v1/v2 access.
// Models required atomic transaction boundaries, not native browser/SQL proof.
import {createHash} from 'node:crypto';
import {canonical,opaque,validateWorld,migrateV1} from './contract-validation.mjs';
const copy=structuredClone,whole=x=>Number.isSafeInteger(x)&&x>=0;
export const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const rawDigest=x=>createHash('sha256').update(x,'utf8').digest('hex');
function must(ok,code){if(!ok)throw Object.assign(Error(code),{code});}
const same=(a,b)=>canonical(a)===canonical(b);
function atomic(target,work,crashAt=null){const draft=copy(target);const crash=where=>{if(crashAt===where)throw Object.assign(Error('CRASH:'+where),{code:'CRASH'});};const result=work(draft,crash);crash('beforeCommit');Object.assign(target,draft);return copy(result);}
function authorize(s,actor){must(actor===s.owner,'UNAUTHORIZED');}
function shape(s){return {owner:s.owner,worldId:s.worldId,generation:s.generation,streamId:s.streamId};}
function matches(a,b){return a.owner===b.owner&&a.worldId===b.worldId&&a.generation===b.generation&&a.streamId===b.streamId;}
export function makeServer(owner,worldId,raw,revision){
 const state=JSON.parse(raw);migrateV1(state,worldId);must(whole(revision),'INVALID_REVISION');
 return {owner,worldId,v1:{revision,state},phase:'V1',barrierVerified:false,candidate:null,v2:null,receipts:new Map(),watermarks:new Map(),operationIdentities:new Map()};
}
export function legacyWrite(server,actor,expected,state){
 authorize(server,actor);must(server.phase!=='ACTIVE','V1_FROZEN');must(expected===server.v1.revision,'LEGACY_CAS_CONFLICT');
 migrateV1(state,server.worldId);
 return atomic(server,d=>{d.v1={revision:expected+1,state:copy(state)};return d.v1;});
}
export function stageMigration(server,actor,{generation,sourceRevision,sourceDigest,rawBackup,rawBackupSha,snapshot},crashAt=null){
 authorize(server,actor);must(server.phase!=='ACTIVE','ALREADY_ACTIVE');must(opaque(generation),'INVALID_GENERATION');
 must(server.v1.revision===sourceRevision&&digest(server.v1.state)===sourceDigest,'LEGACY_SOURCE_CHANGED');
 must(rawDigest(rawBackup)===rawBackupSha&&digest(JSON.parse(rawBackup))===sourceDigest,'BACKUP_HASH_MISMATCH');
 must(same(validateWorld(snapshot),migrateV1(server.v1.state,server.worldId)),'MIGRATION_MISMATCH');
 return atomic(server,d=>{d.phase='STAGED';d.candidate={generation,sourceRevision,sourceDigest,rawBackup,rawBackupSha,snapshot:copy(snapshot)};return {phase:d.phase,sourceRevision,rawBackupSha};},crashAt);
}
// barrierVerified is trusted deployment evidence in the fixture, NOT client input/API.
// Do not set it in a real deployment until old-v1 write rejection is independently verified.
export function activate(server,actor,generation,crashAt=null){
 authorize(server,actor);must(server.phase==='STAGED'&&server.candidate?.generation===generation,'NO_STAGED_GENERATION');must(server.barrierVerified,'V1_WRITE_BARRIER_UNVERIFIED');
 const c=server.candidate;must(server.v1.revision===c.sourceRevision&&digest(server.v1.state)===c.sourceDigest,'LEGACY_SOURCE_CHANGED');
 return atomic(server,d=>{d.phase='ACTIVE';d.v2={generation,storageRevision:0,snapshot:copy(d.candidate.snapshot)};return {phase:d.phase,generation,storageRevision:0};},crashAt);
}
export function makeLocal({owner,worldId,generation,streamId,snapshot,migration=null}){
 validateWorld(snapshot);must(snapshot.worldId===worldId&&opaque(streamId)&&opaque(generation),'INVALID_SCOPE');
 const d={owner,worldId,generation,streamId,snapshot:copy(snapshot),localRevision:-1,ackWatermark:-1,confirmedStorageRevision:snapshot.storageRevision,
  pending:new Map(),hotTicks:new Map(),segments:new Map(),tickIndex:new Map(),commands:new Map(),outbox:null,ackProofs:new Map(),conflict:false};
 if(migration){const op={kind:'migration',id:'migration:'+migration.rawBackupSha,localRevision:0,sourceRevision:migration.sourceRevision,rawBackupSha:migration.rawBackupSha};
  op.fingerprint=digest(op);d.pending.set(0,op);d.localRevision=0;}
 return d;
}
function advanceSynthetic(snapshot){
 const n=copy(snapshot);n.tick++;must(Object.keys(n.modules.core.data.movementTargets).length===0,'MODEL_MOVEMENT_NOT_SUPPORTED');
 for(const p of Object.values(n.modules.agriculture.data.plots))if(p.cropId&&p.watered)p.growthTicks=Math.min(240,p.growthTicks+1);
 return n;
}
export function appendTick(d,id){
 must(!d.conflict,'CONFLICT_HOLD');must(opaque(id),'INVALID_OPERATION_ID');must(!lookupTick(d,id),'TICK_ID_REUSE');
 return atomic(d,x=>{
  const expected=x.localRevision,next=advanceSynthetic(x.snapshot),operationId=id,localRevision=expected+1;
  const fingerprint=digest({operationId,expectedLocalRevision:expected,snapshot:next});
  const receipt={operationId,status:'committed',appliedTick:next.tick,localRevision,commandRevision:next.commandRevision,storageRevision:next.storageRevision};
  const op={kind:'tick',id:'tick:'+id,operationId,localRevision,fromTick:x.snapshot.tick,toTick:next.tick,commandRevision:next.commandRevision,baseStorageRevision:x.snapshot.storageRevision,fingerprint};
  x.snapshot=next;x.localRevision=localRevision;x.pending.set(localRevision,op);x.hotTicks.set(id,{fingerprint,receipt});return {op,receipt};
 });
}
export function appendPurchase(d,id){
 must(!d.conflict,'CONFLICT_HOLD');must(opaque(id)&&!d.commands.has(id),'COMMAND_ID_REUSE');
 return atomic(d,x=>{
  const current=x.snapshot,a=current.modules.agriculture.data;must(a.economy.coins>=15,'INSUFFICIENT_FUNDS');
  const command={id,worldId:x.worldId,actorId:'fixture',type:'agriculture/buy-seeds',payload:{quantity:5},expectedCommandRevision:current.commandRevision};
  a.economy.coins-=15;a.inventory.wheat_seed+=5;current.commandRevision++;x.localRevision++;
  const receipt={commandId:id,status:'accepted',appliedTick:current.tick,commandRevision:current.commandRevision};
  const fingerprint=digest(command),op={kind:'command',id,localRevision:x.localRevision,command,receipt,fingerprint};
  x.commands.set(id,{fingerprint,receipt});x.pending.set(x.localRevision,op);return op;
 });
}
export function stageBatch(local,batchId,maxOps=256,crashAt=null){
 must(opaque(batchId)&&whole(maxOps)&&maxOps>0&&maxOps<=1000,'INVALID_BATCH');must(!local.conflict,'CONFLICT_HOLD');
 if(local.outbox){must(local.outbox.request.batchId===batchId,'OUTBOX_EXISTS');must(digest(local.outbox.request)===local.outbox.requestDigest,'OUTBOX_CORRUPT');return copy(local.outbox);}
 return atomic(local,(d,crash)=>{
  const from=d.ackWatermark+1,through=d.localRevision,count=through-from+1;
  must(count>0,'NOTHING_TO_SYNC');must(count<=maxOps,'BACKLOG_REQUIRES_CHECKPOINT_OR_REPLAY');
  const operations=[];for(let r=from;r<=through;r++){const op=d.pending.get(r);must(op&&op.localRevision===r,'PENDING_GAP');operations.push(copy(op));}
  // Current adapter has latest-only full snapshot. Stage all unacked through current
  // local revision or fail; cannot fabricate an earlier prefix checkpoint.
  must(d.snapshot.storageRevision===d.confirmedStorageRevision,'LOCAL_STORAGE_REVISION_MISMATCH');
  const request={...shape(d),protocol:'0.2',batchId,expectedStorageRevision:d.confirmedStorageRevision,from,through,operations,snapshot:copy(d.snapshot)};
  d.outbox={request,requestDigest:digest(request)};crash('outboxWritten');return d.outbox;
 },crashAt);
}
function assertReplay(server,request,current){
 let s=copy(current);
 for(const op of request.operations){
  if(op.kind==='migration'){
   must(op.localRevision===0&&request.from===0&&request.expectedStorageRevision===0&&op.sourceRevision===server.candidate.sourceRevision&&op.rawBackupSha===server.candidate.rawBackupSha,'MIGRATION_OP_MISMATCH');const {fingerprint,...payload}=op;must(digest(payload)===fingerprint,'OP_FINGERPRINT_MISMATCH');
  }else if(op.kind==='tick'){
   must(op.fromTick===s.tick&&op.toTick===s.tick+1&&op.commandRevision===s.commandRevision&&whole(op.baseStorageRevision)&&op.baseStorageRevision<=request.expectedStorageRevision&&op.id==='tick:'+op.operationId&&opaque(op.operationId),'INVALID_TICK_REPLAY');s=advanceSynthetic(s);const historical=copy(s);historical.storageRevision=op.baseStorageRevision;must(digest({operationId:op.operationId,expectedLocalRevision:op.localRevision-1,snapshot:historical})===op.fingerprint,'OP_FINGERPRINT_MISMATCH');
  }else if(op.kind==='command'){
   // Deliberately narrow synthetic server transition evaluator: this is NOT a
   // production game server. Real integration must prove all command/system rules.
   must(op.id===op.command.id&&digest(op.command)===op.fingerprint,'OP_FINGERPRINT_MISMATCH');must(op.command.type==='agriculture/buy-seeds'&&op.command.payload.quantity===5&&op.command.expectedCommandRevision===s.commandRevision&&op.receipt.status==='accepted'&&op.receipt.appliedTick===s.tick,'MODEL_COMMAND_UNSUPPORTED');
   const a=s.modules.agriculture.data;must(a.economy.coins>=15,'INSUFFICIENT_FUNDS');a.economy.coins-=15;a.inventory.wheat_seed+=5;s.commandRevision++;
   must(op.receipt.commandRevision===s.commandRevision,'RECEIPT_REPLAY_MISMATCH');
  }else throw Object.assign(Error('UNKNOWN_OP'),{code:'UNKNOWN_OP'});
 }
 must(same(s,request.snapshot),'SNAPSHOT_REPLAY_MISMATCH');
}
const serverKey=r=>JSON.stringify([r.owner,r.worldId,r.generation,r.streamId,r.batchId]);
export function serverCommit(server,actor,request,crashAt=null){
 authorize(server,actor);must(server.phase==='ACTIVE'&&server.barrierVerified&&server.v2,'V2_NOT_ACTIVE');
 must(request.owner===actor&&request.worldId===server.worldId&&request.generation===server.v2.generation&&opaque(request.streamId)&&opaque(request.batchId)&&request.protocol==='0.2','VERSION_OR_SCOPE_MISMATCH');
 validateWorld(request.snapshot);must(request.snapshot.worldId===server.worldId,'VERSION_OR_SCOPE_MISMATCH');
 const fingerprint=digest(request),key=serverKey(request),prior=server.receipts.get(key);
 if(prior){must(prior.requestDigest===fingerprint,'BATCH_ID_REUSE');return copy(prior);}
 must(request.expectedStorageRevision===server.v2.storageRevision&&request.snapshot.storageRevision===request.expectedStorageRevision,'CAS_CONFLICT');
 const watermark=server.watermarks.get(request.streamId)??-1;
 must(request.from===watermark+1&&whole(request.through)&&request.through>=request.from&&request.operations.length===request.through-request.from+1&&request.operations.length<=1000,'WATERMARK_GAP');
 const ids=new Set();
 for(let i=0;i<request.operations.length;i++){
  const op=request.operations[i];must(op.localRevision===request.from+i&&/^[a-f0-9]{64}$/.test(op.fingerprint)&&typeof op.id==='string','INVALID_OP_SEQUENCE');
  const opKey=JSON.stringify([request.owner,request.worldId,request.generation,op.kind,op.id]);
  must(!ids.has(opKey),'OP_ID_REUSE_IN_BATCH');ids.add(opKey);
  const oldOp=server.operationIdentities.get(opKey);if(oldOp)throw Object.assign(Error(oldOp.fingerprint===op.fingerprint?'OP_ALREADY_COMMITTED':'OP_ID_REUSE'),{code:oldOp.fingerprint===op.fingerprint?'OP_ALREADY_COMMITTED':'OP_ID_REUSE'});
 }
 assertReplay(server,request,server.v2.snapshot);
 return atomic(server,(d,crash)=>{
  let n=copy(request.snapshot);n.storageRevision++;
  d.v2={...d.v2,storageRevision:n.storageRevision,snapshot:n};crash('serverWorldWritten');
  const ack={...shape(request),batchId:request.batchId,requestDigest:fingerprint,from:request.from,through:request.through,
   previousStorageRevision:request.expectedStorageRevision,newStorageRevision:n.storageRevision,committedSnapshotDigest:digest(n),watermark:request.through};
  for(const op of request.operations){const opKey=JSON.stringify([request.owner,request.worldId,request.generation,op.kind,op.id]);d.operationIdentities.set(opKey,{fingerprint:op.fingerprint,batchKey:key,localRevision:op.localRevision});}
  d.watermarks.set(request.streamId,request.through);d.receipts.set(key,ack);crash('serverReceiptWritten');return ack;
 },crashAt);
}
export function readReceipt(server,actor,request){authorize(server,actor);must(request.owner===actor&&request.worldId===server.worldId&&request.generation===server.v2?.generation,'VERSION_OR_SCOPE_MISMATCH');return copy(server.receipts.get(serverKey(request))??null);}
export function applyAck(local,ack,authenticatedReadback,currentRemoteRevision,crashAt=null){
 // Production must obtain readback and current revision through authenticated RPC,
 // not accept an arbitrary caller-controlled proof object. Model tests this boundary.
 must(authenticatedReadback&&same(ack,authenticatedReadback)&&matches(ack,local),'ACK_NOT_VERIFIED');
 const prior=local.ackProofs.get(ack.batchId);if(prior){must(same(prior.ack,ack),'ACK_REUSE');must(whole(currentRemoteRevision)&&currentRemoteRevision>=local.confirmedStorageRevision,'REMOTE_REVISION_UNVERIFIED');if(currentRemoteRevision>local.confirmedStorageRevision)return atomic(local,d=>{d.conflict=true;return prior;});return copy(prior);}
 must(local.outbox,'OUTBOX_MISSING');const {request,requestDigest}=local.outbox;
 must(ack.batchId===request.batchId&&ack.requestDigest===requestDigest&&ack.from===local.ackWatermark+1&&ack.from===request.from&&ack.through===request.through&&ack.watermark===ack.through&&ack.previousStorageRevision===local.confirmedStorageRevision&&ack.newStorageRevision===ack.previousStorageRevision+1,'ACK_RANGE_MISMATCH');
 const committed=copy(request.snapshot);committed.storageRevision=ack.newStorageRevision;must(digest(committed)===ack.committedSnapshotDigest,'ACK_STATE_MISMATCH');
 must(whole(currentRemoteRevision)&&currentRemoteRevision>=ack.newStorageRevision,'REMOTE_REVISION_UNVERIFIED');
 return atomic(local,(d,crash)=>{
  const manifest=request.operations.map(op=>({localRevision:op.localRevision,id:op.id,fingerprint:op.fingerprint,kind:op.kind}));
  for(const r of manifest){const live=d.pending.get(r.localRevision);must(live&&live.id===r.id&&live.fingerprint===r.fingerprint&&live.kind===r.kind,'ACK_PENDING_CHANGED');}
  d.ackWatermark=ack.through;d.confirmedStorageRevision=ack.newStorageRevision;
  // Never replace newer local simulation state with the older uploaded snapshot.
  d.snapshot.storageRevision=ack.newStorageRevision;
  d.conflict=currentRemoteRevision>ack.newStorageRevision;
  crash('watermarkWritten');const proof={ack:copy(ack),manifest};d.ackProofs.set(ack.batchId,proof);d.outbox=null;crash('ackProofWritten');return proof;
 },crashAt);
}
function proofFor(d,op){
 for(const p of d.ackProofs.values()){
  const r=p.manifest.find(x=>x.localRevision===op.localRevision);
  if(r){must(matches(p.ack,d)&&p.ack.from<=op.localRevision&&p.ack.through>=op.localRevision&&r.id===op.id&&r.fingerprint===op.fingerprint&&r.kind===op.kind,'ACK_PROOF_MISMATCH');return p.ack;}
 }throw Object.assign(Error('NO_ACK_PROOF'),{code:'NO_ACK_PROOF'});
}
const tuple=(id,m)=>[id,m.fingerprint,m.receipt.appliedTick,m.receipt.localRevision,m.receipt.commandRevision,m.receipt.storageRevision];
function expand(t){must(Array.isArray(t)&&t.length===6&&opaque(t[0])&&/^[a-f0-9]{64}$/.test(t[1])&&t.slice(2).every(whole),'INVALID_PACKED_TICK');return {fingerprint:t[1],receipt:{operationId:t[0],status:'committed',appliedTick:t[2],localRevision:t[3],commandRevision:t[4],storageRevision:t[5]}};}
export function lookupTick(d,id,fingerprint){
 const hot=d.hotTicks.get(id),idx=d.tickIndex.get(id);
 must(!(hot&&idx),'TICK_ID_DUPLICATE_STORAGE');
 let m=hot;
 if(idx){
  const seg=d.segments.get(idx.segmentId);must(seg&&digest(seg.entries)===idx.segmentId,'PACKED_SEGMENT_CORRUPT');
  const t=seg.entries[idx.offset];must(t?.[0]===id,'PACKED_INDEX_CORRUPT');m=expand(t);
 }
 if(!m){
  // Missing secondary index must not turn a retained identity into unseen ID.
  // Bounded model scans segments on unusual miss; real design needs verified
  // segment index/manifest integrity and bounded proof-preserving lookup.
  for(const [segmentId,seg] of d.segments){must(digest(seg.entries)===segmentId,'PACKED_SEGMENT_CORRUPT');must(!seg.entries.some(t=>t[0]===id),'PACKED_INDEX_MISSING');}
  return null;
 }
 must(m.receipt.operationId===id,'TICK_RECEIPT_CORRUPT');
 if(fingerprint!==undefined)must(m.fingerprint===fingerprint,'TICK_ID_REUSE');
 return copy(m);
}
export function planCompaction(local,maxTicks=256){
 must(whole(maxTicks)&&maxTicks>0&&maxTicks<=1000,'INVALID_COMPACTION_LIMIT');
 const ops=[...local.pending.values()].filter(x=>x.kind==='tick'&&x.localRevision<=local.ackWatermark).sort((a,b)=>a.localRevision-b.localRevision).slice(0,maxTicks);
 if(!ops.length)return null;
 const entries=[];
 for(const op of ops){
  proofFor(local,op);const hot=local.hotTicks.get(op.operationId);
  must(hot&&hot.fingerprint===op.fingerprint&&hot.receipt.localRevision===op.localRevision&&!local.tickIndex.has(op.operationId),'TICK_MARKER_MISSING_OR_CHANGED');
  entries.push(tuple(op.operationId,hot));
 }
 return {segmentId:digest(entries),watermark:local.ackWatermark,entries,revisions:ops.map(op=>op.localRevision)};
}
export function compact(local,plan,crashAt=null){
 must(plan&&digest(plan.entries)===plan.segmentId&&plan.entries.length===plan.revisions.length&&new Set(plan.revisions).size===plan.revisions.length,'INVALID_COMPACTION_PLAN');
 const existing=local.segments.get(plan.segmentId);
 if(existing){
  must(same(existing.entries,plan.entries)&&digest(existing.entries)===plan.segmentId,'PACKED_SEGMENT_CORRUPT');
  for(const [i,t] of plan.entries.entries()){
   const idx=local.tickIndex.get(t[0]);must(idx?.segmentId===plan.segmentId&&idx.offset===i&&!local.hotTicks.has(t[0])&&!local.pending.has(plan.revisions[i]),'INCOMPLETE_COMPACTION');
   must(same(lookupTick(local,t[0],t[1]),expand(t)),'PACKED_RECEIPT_MISMATCH');
  }return {duplicate:true,count:plan.entries.length};
 }
 return atomic(local,(d,crash)=>{
  must(d.ackWatermark===plan.watermark,'COMPACTION_WATERMARK_CHANGED');
  for(const [i,t] of plan.entries.entries()){
   const r=plan.revisions[i],op=d.pending.get(r),hot=d.hotTicks.get(t[0]);
   must(op?.kind==='tick'&&op.operationId===t[0]&&op.fingerprint===t[1]&&op.localRevision===r&&r<=d.ackWatermark,'COMPACTION_NOT_ACKNOWLEDGED');
   proofFor(d,op);must(hot&&same(tuple(t[0],hot),t)&&!d.tickIndex.has(t[0]),'TICK_MARKER_MISSING_OR_CHANGED');
  }
  d.segments.set(plan.segmentId,{entries:copy(plan.entries)});crash('segmentWritten');
  for(const [i,t] of plan.entries.entries())d.tickIndex.set(t[0],{segmentId:plan.segmentId,offset:i});
  crash('indexWritten');
  for(const [i,t] of plan.entries.entries()){d.hotTicks.delete(t[0]);d.pending.delete(plan.revisions[i]);}
  crash('oldRowsDeleted');return {duplicate:false,count:plan.entries.length};
 },crashAt);
}
