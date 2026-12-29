// Shared Farm Protocol1 authoritative SERVER REFERENCE MODEL only.
// This does not implement SQL, real auth, HTTP, native IDB, or deployment.
import {createHash} from 'node:crypto';
import {canonical,opaque,validateWorld,validateCommandIdentity,validateCommand,migrateV1} from './contract-validation.mjs';
export const PROTOCOL_VERSION=1,HEARTBEAT_MS=10000,LEASE_MS=30000,TICK_MS=50,MAX_ADVANCE_TICKS=100,MAX_GRACE_TICKS=600,HOT_TAIL_LIMIT=64;
const copy=structuredClone, whole=x=>Number.isSafeInteger(x)&&x>=0, same=(x,y)=>canonical(x)===canonical(y);
export const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const rawDigest=x=>createHash('sha256').update(x,'utf8').digest('hex');
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const inc=x=>(BigInt(x)+1n).toString();
const slotOK=x=>x===0||x===1;
const actors=['ren','calla'],characters=['ren','calla'];
const keys=(x,required,optional=[])=>x&&typeof x==='object'&&!Array.isArray(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k));
export class ProtocolError extends Error{constructor(code,kind='fatal'){super(code);this.code=code;this.kind=kind;}}
const must=(ok,code,kind='fatal')=>{if(!ok)throw new ProtocolError(code,kind);};
const isqrt=n=>{let lo=0n,hi=n+1n;while(hi-lo>1n){let m=(lo+hi)>>1n;if(m*m<=n)lo=m;else hi=m;}return lo;};
const roundDiv=(n,d)=>{let a=n<0n?-n:n,q=(2n*a+d)/(2n*d);return n<0n?-q:q;};
// Exact reference integer movement from ratified v0.2 contract, no ambient RNG.
export function moveOne(p,target){let dx=BigInt(target.x-p.x),dz=BigInt(target.z-p.z),distance2=dx*dx+dz*dz;if(distance2<=135n**2n)return {...target};let d=isqrt(distance2),clamp=n=>Math.max(0,Math.min(12000,n));return {x:clamp(p.x+Number(roundDiv(dx*135n,d))),z:clamp(p.z+Number(roundDiv(dz*135n,d)))};}
export function advanceWorldOne(snapshot){
 must(whole(snapshot.tick+1),'TICK_OVERFLOW');
 const n=copy(snapshot),c=n.modules.core.data;
 for(const char of characters){const target=c.movementTargets[char];if(target){const p=moveOne(c.positions[char],target);c.positions[char]=p;if(same(p,target))delete c.movementTargets[char];}}
 for(const p of Object.values(n.modules.agriculture.data.plots))if(p.cropId&&p.watered)p.growthTicks=Math.min(240,p.growthTicks+1);
 n.tick++;return n;
}
// Namespace-only migration; preserve prior envelope, coordinates and movement targets.
// Prior Core1 activeCharacter is not authority in a shared world.
export function migrateCore1(snapshot){
 validateWorld(snapshot);const out=copy(snapshot),d=out.modules.core.data;
 out.modules.core={version:2,data:{positions:{ren:d.positions.Ren,calla:d.positions.Calla},
  movementTargets:Object.fromEntries(Object.entries(d.movementTargets).map(([id,p])=>[id.toLowerCase(),p]))}};
 return validateSharedWorld(out);
}
export function validateSharedWorld(snapshot){
 const c=snapshot?.modules?.core,d=c?.data;
 must(keys(c,['version','data'])&&c.version===2&&keys(d,['positions','movementTargets'])&&keys(d.positions,actors)&&keys(d.movementTargets,[],actors),'INCOMPATIBLE_VERSION');
 const back=copy(snapshot);
 back.modules.core={version:1,data:{activeCharacter:'Ren',positions:{Ren:d.positions.ren,Calla:d.positions.calla},
  movementTargets:Object.fromEntries(Object.entries(d.movementTargets).map(([id,p])=>[id==='ren'?'Ren':'Calla',p]))}};
 validateWorld(back);return snapshot;
}
// Synthetic trusted construction proof abstracts *future* verified migration/old-v1 barrier.
// Never treat a client-supplied boolean as production approval.
export function initialize({ownerUserId,memberUserIds=[],worldId,worldGeneration,snapshot,legacyProof,authSessions,nowMs,hotTailLimit=HOT_TAIL_LIMIT,maxAdvanceTicks=MAX_ADVANCE_TICKS}){
 must(opaque(ownerUserId)&&opaque(worldId)&&dec(worldGeneration)&&worldGeneration!=='0','INVALID_WORLD_IDENTITY');
 must(typeof nowMs==='function'&&whole(hotTailLimit)&&hotTailLimit>=1&&hotTailLimit<=HOT_TAIL_LIMIT&&whole(maxAdvanceTicks)&&maxAdvanceTicks>=1&&maxAdvanceTicks<=MAX_ADVANCE_TICKS,'INVALID_SERVER_CONFIG');
 must(legacyProof&&legacyProof.phase==='ACTIVE'&&legacyProof.oldV1WriteBarrierVerified===true&&legacyProof.worldGeneration===worldGeneration&&whole(legacyProof.sourceRevision),'V1_MIGRATION_NOT_ACTIVE');
 must(typeof legacyProof.rawBackup==='string'&&rawDigest(legacyProof.rawBackup)===legacyProof.rawBackupSha,'LEGACY_BACKUP_MISMATCH');
 const parsed=JSON.parse(legacyProof.rawBackup);must(digest(parsed)===legacyProof.sourceDigest,'LEGACY_MIGRATION_MISMATCH');migrateV1(parsed,worldId);
 const core1=validateWorld(legacyProof.sourceCore1Snapshot);must(core1.worldId===worldId&&digest(core1)===legacyProof.sourceCore1Digest&&legacyProof.sourceCore1StorageRevision===core1.storageRevision&&same(migrateCore1(core1),validateSharedWorld(snapshot)),'CORE_NAMESPACE_MIGRATION_MISMATCH');
 must(snapshot.worldId===worldId,'INVALID_INITIAL_SNAPSHOT');
 must(memberUserIds.length===0,'OWNER_ONLY_WORLD');const members=new Set([ownerUserId]);
 const auth=new Map();
 for(const a of authSessions){must(typeof a.token==='string'&&a.token.length>0&&opaque(a.authSessionId)&&opaque(a.userId)&&!auth.has(a.token)&&![...auth.values()].some(x=>x.authSessionId===a.authSessionId),'INVALID_TRUSTED_AUTH_FIXTURE');auth.set(a.token,{authSessionId:a.authSessionId,userId:a.userId,active:true});}
 const now=nowMs();must(whole(now)&&whole(now+LEASE_MS)&&now<=8640000000000000-LEASE_MS,'INVALID_SERVER_CLOCK');
 const data={ownerUserId,members,worldId,worldGeneration,legacyProof:copy(legacyProof),auth,
  world:copy(snapshot),clock:{anchorTick:snapshot.tick,anchorServerTimeMs:now,running:false,activeUntilMs:now,simulationVersion:1},lastObservedServerMs:now,
  slots:[{epoch:'0',holder:null},{epoch:'0',holder:null}],playSessions:new Map(),nextPlaySession:'0',
  eventSequence:0,archive:new Map(),controlArchive:new Map(),hotEvents:[],checkpoints:[],hotTailLimit,maxAdvanceTicks,
  // Invariant: no per-tick pending rows/journal. This explicit zero counter is evidence.
  pendingTickRows:0};
 const server=new SharedFarmModel(data,nowMs);server.writeCheckpoint(data);return server;
}
class SharedFarmModel{
 constructor(data,nowMs){this.data=data;this.nowMs=nowMs;}
 auth(d,token){const a=d.auth.get(token);must(a?.active&&d.members.has(a.userId),'UNAUTHORIZED');return a;}
 time(d){const now=this.nowMs();must(whole(now)&&whole(now+LEASE_MS)&&now<=8640000000000000-LEASE_MS&&now>=d.lastObservedServerMs&&now>=d.clock.anchorServerTimeMs,'SERVER_CLOCK_REGRESSION','retryable');return now;}
 session(d,a,playSessionId){const p=d.playSessions.get(playSessionId);must(p&&p.authSessionId===a.authSessionId&&p.userId===a.userId&&p.worldGeneration===d.worldGeneration,'UNAUTHORIZED_PLAY_SESSION');return p;}
 isAuthLive(d,p){return d.members.has(p.userId)&&[...d.auth.values()].some(a=>a.active&&a.authSessionId===p.authSessionId&&a.userId===p.userId);}
 liveHolder(d,slot,now){const h=d.slots[slot].holder,p=h&&d.playSessions.get(h.playSessionId);return h&&p&&p.slot===slot&&p.leaseEpoch===d.slots[slot].epoch&&h.epoch===p.leaseEpoch&&p.status==='leased'&&h.leaseUntilMs>now&&this.isAuthLive(d,p)?h:null;}
 fence(d,a,r,now){
  const p=this.session(d,a,r.playSessionId);must(slotOK(r.slot)&&dec(r.leaseEpoch),'INVALID_FENCE');
  const h=this.liveHolder(d,r.slot,now);
  must(h&&p.slot===r.slot&&h.playSessionId===p.playSessionId&&h.epoch===r.leaseEpoch&&p.leaseEpoch===r.leaseEpoch,'STALE_LEASE','conflict');return {p,h};
 }
 activeUntil(d,now){const dates=d.slots.map((_,slot)=>this.liveHolder(d,slot,now)?.leaseUntilMs).filter(x=>x!==undefined&&x!==null);return dates.length?Math.max(...dates):null;}
 reanchor(d,now){
  const activeUntil=this.activeUntil(d,now),c=d.clock;
  if(activeUntil===null){c.running=false;c.activeUntilMs=now;c.anchorTick=d.world.tick;c.anchorServerTimeMs=now;}
  else if(!c.running){c.running=true;c.activeUntilMs=activeUntil;c.anchorTick=d.world.tick;c.anchorServerTimeMs=now;}
  else c.activeUntilMs=activeUntil;
 }
 advance(d,now){
  const c=d.clock;must(c.anchorTick===d.world.tick,'CLOCK_SNAPSHOT_MISMATCH');
  if(!c.running)return {dirty:false,processed:0,remaining:0};
  must(whole(c.activeUntilMs)&&c.activeUntilMs>=c.anchorServerTimeMs,'INVALID_RUNNING_ANCHOR');
  const horizon=Math.min(now,c.activeUntilMs),due=Math.floor((horizon-c.anchorServerTimeMs)/TICK_MS);
  must(due>=0,'SERVER_CLOCK_REGRESSION','retryable');
  const count=Math.min(d.maxAdvanceTicks,due);
  for(let i=0;i<count;i++)d.world=advanceWorldOne(d.world);
  c.anchorTick=d.world.tick;c.anchorServerTimeMs+=count*TICK_MS;
  if(due>count)return {dirty:count>0,processed:count,remaining:due-count};
  let dirty=count>0;
  if(now>=c.activeUntilMs){c.running=false;c.activeUntilMs=now;c.anchorTick=d.world.tick;c.anchorServerTimeMs=now;dirty=true;}
  return {dirty,processed:count,remaining:0};
 }
 checkpointPayload(d){return {worldId:d.worldId,worldGeneration:d.worldGeneration,completedTick:d.world.tick,lastEventSequence:d.eventSequence,
   commandRevision:d.world.commandRevision,storageRevision:d.world.storageRevision,snapshot:copy(d.world),clock:copy(d.clock),simulationVersion:d.world.simulationVersion,contentVersion:d.world.contentVersion};}
 verifyCheckpoint(checkpoint){
  must(checkpoint,'CHECKPOINT_CORRUPT');const {checkpointId,createdAt,stateHash,...payload}=checkpoint;
  must(checkpointId==='cp_'+payload.storageRevision&&typeof createdAt==='string'&&digest(payload)===stateHash,'CHECKPOINT_CORRUPT');
  validateSharedWorld(payload.snapshot);must(payload.completedTick===payload.snapshot.tick&&payload.clock.anchorTick===payload.completedTick&&payload.commandRevision===payload.snapshot.commandRevision&&payload.storageRevision===payload.snapshot.storageRevision,'CHECKPOINT_CORRUPT');return checkpoint;
 }
 writeCheckpoint(d){
  const payload=this.checkpointPayload(d);validateSharedWorld(payload.snapshot);
  const checkpoint={...payload,checkpointId:'cp_'+payload.storageRevision,createdAt:new Date(d.lastObservedServerMs).toISOString(),stateHash:digest(payload)};d.checkpoints.push(checkpoint);if(d.checkpoints.length>2)d.checkpoints.shift();
  for(const cp of d.checkpoints)this.verifyCheckpoint(cp);
  // Hot events may be evicted only after a verified checkpoint covers them and
  // the exact archival receipt remains. No arbitrary receipt deletion.
  while(d.hotEvents.length>d.hotTailLimit){
   const e=d.hotEvents[0],arch=d.archive.get(e.command.id);
   must(checkpoint.lastEventSequence>=e.eventSequence&&arch&&same(arch.receipt,e.receipt),'UNSAFE_EVENT_EVICTION');
   d.hotEvents.shift();
  }
 }
 latest(d){const cp=this.verifyCheckpoint(d.checkpoints.at(-1));const {checkpointId,createdAt,stateHash,...payload}=cp;must(same(payload,this.checkpointPayload(d)),'CHECKPOINT_HEAD_MISMATCH');return copy(cp);}
 // Atomic model: clone draft, sample trusted server time AFTER serialization entry,
 // mutate, commit one revision/checkpoint, and publish result only after success.
 // Actual SQL/IDB transactional behavior must be implemented and independently tested.
 atomic(token,work,crashAt=null){
  const d=copy(this.data),a=this.auth(d,token),now=this.time(d);for(const checkpoint of d.checkpoints)this.verifyCheckpoint(checkpoint);this.latest(d);
  const crash=where=>{if(crashAt===where)throw new ProtocolError('CRASH:'+where,'retryable');};
  const result=work(d,a,now,crash);
  d.lastObservedServerMs=now;
  const checkpointChanged=!same(this.checkpointPayload(d),this.checkpointPayload(this.data));
  if(checkpointChanged){must(result.dirty,'UNDECLARED_WORLD_MUTATION');must(whole(d.world.storageRevision+1),'STORAGE_REVISION_OVERFLOW');d.world.storageRevision++;this.writeCheckpoint(d);crash('checkpointWritten');}
  const value=copy(result.value(d));
  crash('beforeCommit');this.data=d;return value;
 }
 catchup(d,adv){return {dirty:adv.dirty,value:x=>({kind:'retryable',protocolVersion:1,worldGeneration:x.worldGeneration,code:'AUTHORITY_BUSY'})};}
 controlView(d,a,p,now,kind,fields={}){
  return {kind,protocolVersion:1,playSessionId:p.playSessionId,worldGeneration:d.worldGeneration,serverTimeMs:now,
    slots:[0,1].map(slot=>({slot,characterId:actors[slot],available:!this.liveHolder(d,slot,now),ownedByThisSession:this.liveHolder(d,slot,now)?.playSessionId===p.playSessionId})),...fields};
 }
 leaseFields(d,slot){const h=d.slots[slot].holder;return {slot,leaseEpoch:h.epoch,expiresAtServerMs:h.leaseUntilMs};}
 failure(token,r,e){
  let code=e.code,kind=e.kind;
  if(code?.startsWith('CRASH:')){kind='retryable';code='TRANSACTION_ABORTED';}
  const conflicts=['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE','STALE_WORLD_GENERATION','COMMAND_ID_REUSE','STALE_CLIENT_SEQUENCE','REQUEST_ID_REUSE','STALE_REVISION'];
  const retry=['TEMPORARY_UNAVAILABLE','TRANSACTION_ABORTED','TIMEOUT','AUTHORITY_BUSY'];
  const fatal=['UNAUTHORIZED','INCOMPATIBLE_VERSION','INVALID_PAYLOAD','WORLD_HELD'];
  if(!conflicts.includes(code)&&!retry.includes(code)&&!fatal.includes(code)){
   if(code==='SERVER_CLOCK_REGRESSION'){kind='retryable';code='AUTHORITY_BUSY';}
   else if(code?.startsWith('UNAUTHORIZED')){kind='fatal';code='UNAUTHORIZED';}
   else if(code?.includes('OVERFLOW')||code?.includes('CORRUPT')||code?.includes('HEAD_MISMATCH')){kind='fatal';code='WORLD_HELD';}
   else{kind='fatal';code='INVALID_PAYLOAD';}
  }
  if(r?.op?.startsWith('character/')&&['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE','STALE_WORLD_GENERATION','REQUEST_ID_REUSE'].includes(code)){
   try{const a=this.auth(this.data,token),p=this.session(this.data,a,r.playSessionId),now=this.time(this.data);return this.controlView(this.data,a,p,now,'conflict',{code});}catch{/* no slot visibility for invalid subject */}
  }
  return {kind,protocolVersion:1,worldGeneration:this.data.worldGeneration,code};
 }
 common(r){
  must(r&&r.protocolVersion===PROTOCOL_VERSION,'INCOMPATIBLE_VERSION');
  if(r.op!=='session/open')must(dec(r.worldGeneration)&&r.worldGeneration===this.data.worldGeneration,'STALE_WORLD_GENERATION','conflict');
  else must(r.worldId===this.data.worldId,'WORLD_MISMATCH');
 }
 controlKey(a,r){return JSON.stringify([a.authSessionId,r.op==='session/open'?'open':r.playSessionId,r.requestId]);}
 control(d,a,r){must(opaque(r.requestId),'INVALID_REQUEST_ID');const k=this.controlKey(a,r),old=d.controlArchive.get(k),fingerprint=digest(r);
  if(old){must(old.fingerprint===fingerprint,'REQUEST_ID_REUSE','conflict');return {key:k,fingerprint,old};}return {key:k,fingerprint,old:null};}
 controlCommit(d,ctrl,fields,crash){
  const receipt=copy(fields);
  d.controlArchive.set(ctrl.key,{fingerprint:ctrl.fingerprint,receipt});crash('controlReceiptWritten');return receipt;
 }
 call(token,r,{crashAt=null}={}){
  try{
   const auth=this.auth(this.data,token);this.common(r);
   if(r.op==='session/open')return this.openSession(token,r,crashAt);
   if(r.op==='world/command')return this.command(token,r,crashAt);
   if(r.op==='world/sync')return this.read(token,r,crashAt);
   if(r.op==='world/receipt')return this.readReceipt(token,r);
   const supported=['character/available','character/claim','character/heartbeat','character/release','character/resume'];
   must(supported.includes(r.op),'UNKNOWN_OPERATION');must(opaque(r.playSessionId),'INVALID_PLAY_SESSION');
   this.session(this.data,auth,r.playSessionId);
   return this.character(token,r,crashAt);
  }catch(e){if(e instanceof ProtocolError)return this.failure(token,r,e);if(e.message==='INVALID_PAYLOAD'||e.message==='INVALID_JSON'||e.message==='INCOMPATIBLE_VERSION')return this.failure(token,r,new ProtocolError('INVALID_PAYLOAD'));throw e;}
 }
 openSession(token,r,crashAt){
  must(keys(r,['op','protocolVersion','worldId','requestId']),'INVALID_REQUEST');
  return this.atomic(token,(d,a,now,crash)=>{
   const ctrl=this.control(d,a,r);if(ctrl.old)return {dirty:false,value:()=>ctrl.old.receipt};
   const adv=this.advance(d,now);if(adv.remaining)return this.catchup(d,adv);
   d.nextPlaySession=inc(d.nextPlaySession);const playSessionId='play_'+d.nextPlaySession;
   must(!d.playSessions.has(playSessionId)&&playSessionId!==a.authSessionId,'PLAY_SESSION_COLLISION');
   d.playSessions.set(playSessionId,{playSessionId,authSessionId:a.authSessionId,userId:a.userId,worldGeneration:d.worldGeneration,slot:null,leaseEpoch:null,status:'open',lastClientSequence:0});crash('playSessionWritten');
   const receipt=this.controlCommit(d,ctrl,this.controlView(d,a,d.playSessions.get(playSessionId),now,'opened'),crash);
   return {dirty:true,value:()=>receipt};
  },crashAt);
 }
 character(token,r,crashAt){
  const base=['op','protocolVersion','playSessionId','worldGeneration'];
  const extra=r.op==='character/available'?[]:r.op==='character/claim'?['slot','requestId']:['character/resume','character/heartbeat'].includes(r.op)?['slot','leaseEpoch']:['slot','leaseEpoch','requestId'];
  must(keys(r,[...base,...extra]),'INVALID_REQUEST');
  return this.atomic(token,(d,a,now,crash)=>{
   const p=this.session(d,a,r.playSessionId);
   const ctrl=['character/claim','character/release'].includes(r.op)?this.control(d,a,r):null;
   if(ctrl?.old)return {dirty:false,value:()=>ctrl.old.receipt};
   if(r.op!=='character/available')must(slotOK(r.slot),'INVALID_SLOT');
   if(r.op!=='character/claim'&&r.op!=='character/available')this.fence(d,a,r,now);
   if(r.op==='character/claim'){
    for(let slot=0;slot<2;slot++){
     const h=this.liveHolder(d,slot,now),q=h&&d.playSessions.get(h.playSessionId);
     if(h&&q.authSessionId===a.authSessionId)must(q.playSessionId===p.playSessionId&&slot===r.slot,'SESSION_ALREADY_CLAIMED','conflict');
     if(slot===r.slot&&h)must(h.playSessionId===p.playSessionId,'CHARACTER_BUSY','conflict');
    }
    // A new explicit claim after expiry/release may obtain a new fence. Resume/renew never resurrect.
   }
   const adv=this.advance(d,now);if(adv.remaining)return this.catchup(d,adv);
   if(r.op==='character/available'){
    return {dirty:adv.dirty,value:x=>this.controlView(x,a,p,now,'available')};
   }
   if(r.op==='character/resume'){
    // Resume is a fenced read-only restoration. Renew explicitly with heartbeat.
    return {dirty:adv.dirty,value:x=>this.controlView(x,a,p,now,'resumed',this.leaseFields(x,r.slot))};
   }
   let resultKind;
   if(r.op==='character/claim'){
    const existing=this.liveHolder(d,r.slot,now);
    if(!existing){
     const slot=d.slots[r.slot],old=slot.holder&&d.playSessions.get(slot.holder.playSessionId);if(old)old.status='expired';
     slot.epoch=inc(slot.epoch);must(dec(slot.epoch),'LEASE_EPOCH_OVERFLOW');
     p.slot=r.slot;p.leaseEpoch=slot.epoch;p.status='leased';
     slot.holder={playSessionId:p.playSessionId,epoch:slot.epoch,leaseUntilMs:now+LEASE_MS};
    }
    resultKind='claimed';
   }else if(r.op==='character/heartbeat'){
    const {h}=this.fence(d,a,r,now);h.leaseUntilMs=now+LEASE_MS;resultKind='renewed';
   }else if(r.op==='character/release'){
    this.fence(d,a,r,now);d.slots[r.slot].holder=null;d.slots[r.slot].epoch=inc(d.slots[r.slot].epoch);must(dec(d.slots[r.slot].epoch),'LEASE_EPOCH_OVERFLOW');p.status='released';resultKind='released';
   }
   crash('leaseWritten');
   this.reanchor(d,now);
   const fields=this.controlView(d,a,p,now,resultKind,resultKind==='released'?{}:this.leaseFields(d,r.slot));
   const receipt=ctrl?this.controlCommit(d,ctrl,fields,crash):fields;
   return {dirty:true,value:()=>receipt};
  },crashAt);
 }
 // Validate ownership before duplicate lookup; only the authenticated original
 // auth+play session receives the exact archived receipt, even if lease expired.
 command(token,r,crashAt){
  must(keys(r,['op','protocolVersion','playSessionId','worldGeneration','leaseEpoch','clientSequence','command']),'INVALID_REQUEST');
  must(dec(r.leaseEpoch)&&whole(r.clientSequence),'INVALID_SEQUENCE_OR_EPOCH');
  validateCommandIdentity(r.command);validateCommand(r.command);must(r.command.type!=='core/select-character'&&actors.includes(r.command.actorId),'INVALID_PAYLOAD');must(r.command.worldId===this.data.worldId,'WORLD_MISMATCH');
  const fingerprint=digest(r);
  return this.atomic(token,(d,a,now,crash)=>{
   const current=this.session(d,a,r.playSessionId),old=d.archive.get(r.command.id);
   // Idempotency lookup is within the modeled serialization boundary. A racing
   // exact retry that finds the first commit must return its original receipt,
   // not reject the new holder or stale client sequence.
   if(old){
    must(old.authSessionId===a.authSessionId&&old.userId===a.userId&&old.playSessionId===current.playSessionId,'UNAUTHORIZED_RECEIPT');
    must(old.fingerprint===fingerprint,'COMMAND_ID_REUSE','conflict');
    return {dirty:false,value:()=>({...copy(old.receipt),kind:'duplicate'})};
   }
   must(slotOK(current.slot)&&r.command.actorId===actors[current.slot],'UNAUTHORIZED');
   this.fence(d,a,{...r,slot:current.slot},now);
   must(r.clientSequence===current.lastClientSequence+1,'STALE_CLIENT_SEQUENCE','conflict');
   const adv=this.advance(d,now);if(adv.remaining)return this.catchup(d,adv);
   must(whole(d.eventSequence+1),'EVENT_SEQUENCE_OVERFLOW');
   const prior=d.world,command=r.command,execution=Object.freeze({actorId:actors[current.slot],appliedTick:prior.tick,eventSequence:d.eventSequence+1}),effect=this.reduce(prior,command,execution);
   if(effect.ok){d.world=effect.snapshot;must(whole(d.world.commandRevision+1),'COMMAND_REVISION_OVERFLOW');d.world.commandRevision++;}
   current.lastClientSequence=r.clientSequence;crash('commandStateWritten');
   must(whole(d.eventSequence+1),'EVENT_SEQUENCE_OVERFLOW');d.eventSequence++;
   const commandReceipt={commandId:command.id,status:effect.ok?'accepted':'rejected',appliedTick:d.world.tick,commandRevision:d.world.commandRevision,...(!effect.ok?{errorCode:effect.errorCode}:{})};
   const receipt={kind:'committed',protocolVersion:1,worldGeneration:d.worldGeneration,receipt:commandReceipt,eventSequence:d.eventSequence,storageRevision:d.world.storageRevision+1};
   d.archive.set(command.id,{authSessionId:a.authSessionId,userId:a.userId,playSessionId:r.playSessionId,fingerprint,receipt});
   d.hotEvents.push({eventSequence:d.eventSequence,command:copy(command),commandReceipt:copy(commandReceipt),receipt});crash('commandReceiptWritten');
   return {dirty:true,value:()=>receipt};
  },crashAt);
 }
 reduce(snapshot,cmd,execution){
  must(Object.isFrozen(execution)&&execution.actorId===cmd.actorId&&execution.appliedTick===snapshot.tick,'UNAUTHORIZED');
  try{validateCommand(cmd);}catch{return {ok:false,errorCode:'INVALID_PAYLOAD'};}
  if(Object.hasOwn(cmd,'expectedCommandRevision')&&cmd.expectedCommandRevision!==snapshot.commandRevision)return {ok:false,errorCode:'STALE_REVISION'};
  if(cmd.type==='core/select-character')return {ok:false,errorCode:'UNAUTHORIZED'}; // slot is immutable authority
  const next=copy(snapshot),a=next.modules.agriculture.data,c=next.modules.core.data,p=cmd.payload;
  const fail=errorCode=>({ok:false,errorCode});
  switch(cmd.type){
   case 'core/move':c.movementTargets[execution.actorId]={x:p.x,z:p.z};break;
   case 'agriculture/buy-seeds':{const cost=p.quantity/5*15;if(a.economy.coins<cost)return fail('INSUFFICIENT_FUNDS');a.economy.coins-=cost;a.inventory.wheat_seed+=p.quantity;break;}
   case 'agriculture/sell-wheat':if(a.inventory.wheat<p.quantity)return fail('INSUFFICIENT_FUNDS');a.inventory.wheat-=p.quantity;a.economy.coins+=p.quantity*12;break;
   case 'agriculture/plant':{const tile=a.plots[p.tileId];if(tile.cropId!==null)return fail('NOT_READY');if(a.inventory.wheat_seed<1)return fail('INSUFFICIENT_FUNDS');a.inventory.wheat_seed--;Object.assign(tile,{cropId:'wheat',watered:false,growthTicks:0});break;}
   case 'agriculture/water':{const tile=a.plots[p.tileId];if(tile.cropId===null||tile.watered)return fail('NOT_READY');tile.watered=true;break;}
   case 'agriculture/harvest':{const tile=a.plots[p.tileId];if(tile.cropId===null||tile.growthTicks<240)return fail('NOT_READY');Object.assign(tile,{cropId:null,watered:false,growthTicks:0});a.inventory.wheat++;a.harvests++;break;}
   default:return fail('INVALID_PAYLOAD');
  }
  try{validateSharedWorld(next);}catch{return fail('INVALID_PAYLOAD');}return {ok:true,snapshot:next};
 }
 read(token,r,crashAt){
  must(keys(r,['op','protocolVersion','playSessionId','worldGeneration','afterEventSequence'])&&whole(r.afterEventSequence)&&r.afterEventSequence<=this.data.eventSequence,'INVALID_EVENT_CURSOR');
  return this.atomic(token,(d,a,now)=>{
   const p=this.session(d,a,r.playSessionId),adv=this.advance(d,now);if(adv.remaining)return this.catchup(d,adv);
   return {dirty:adv.dirty,value:x=>{
    const cp=this.latest(x),seq=r.afterEventSequence,tail=x.hotEvents.filter(e=>e.eventSequence>seq);
    const complete=seq>0&&tail.length===x.eventSequence-seq&&tail.length<=1000&&tail.every((e,i)=>e.eventSequence===seq+i+1);
    if(complete)return {...this.controlView(x,a,p,now,'events'),afterEventSequence:seq,eventSequence:x.eventSequence,storageRevision:x.world.storageRevision,currentTick:x.world.tick,clock:copy(x.clock),
     events:tail.map(e=>({worldGeneration:x.worldGeneration,eventSequence:e.eventSequence,appliedTick:e.commandReceipt.appliedTick,actorId:e.command.actorId,command:copy(e.command),receipt:copy(e.commandReceipt)}))};
    return {...this.controlView(x,a,p,now,'snapshot'),snapshot:copy(x.world),eventSequence:x.eventSequence,storageRevision:x.world.storageRevision,checkpointHash:cp.stateHash,clock:copy(x.clock)};
   }};
  },crashAt);
 }
 readReceipt(token,r){
  must(keys(r,['op','protocolVersion','worldGeneration','playSessionId','commandId']),'INVALID_REQUEST');
  const a=this.auth(this.data,token);this.session(this.data,a,r.playSessionId);
  const old=this.data.archive.get(r.commandId);must(old&&old.authSessionId===a.authSessionId&&old.userId===a.userId&&old.playSessionId===r.playSessionId,'UNAUTHORIZED_RECEIPT');
  return {...copy(old.receipt),kind:'duplicate'};
 }
}
