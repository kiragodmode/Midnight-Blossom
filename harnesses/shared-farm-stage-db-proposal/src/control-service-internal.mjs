// SharedFarm1 trusted control service; source only. No actual DB/auth or deployment.
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {canonical,opaque} from './contract-validation.mjs';
import {validateSharedWorld} from './shared-farm-server-model.mjs';
import {advancePortableTick} from './portable-kernel.mjs';
import {proofDigest} from './command-service-internal.mjs'; // exact pinned command proof encoding
const whole=x=>Number.isSafeInteger(x)&&x>=0, clone=structuredClone;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&keys.every(k=>Object.hasOwn(v,k))&&Object.keys(v).length===keys.length;
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const digest=x=>createHash('sha256').update(canonical(x),'utf8').digest('hex');
const hashEqual=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
class Fault extends Error{constructor(kind,code){super(code);this.kind=kind;this.code=code;}}
const deny=(kind,code)=>{throw new Fault(kind,code);};
const ensure=(v,kind='fatal',code='WORLD_HELD')=>{if(!v)deny(kind,code);};
const n=x=>{if(typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x))x=Number(x);ensure(whole(x));return x;};
const gen=x=>{const g=String(x);ensure(decimal(g));return g;};
const epochInc=x=>{const g=(BigInt(gen(x))+1n).toString();ensure(decimal(g));return g;};
const wire=(kind,worldGeneration,code)=>({kind,protocolVersion:1,worldGeneration,code});
const keysFor={ 'character/available':[], 'character/claim':['slot','requestId'], 'character/heartbeat':['slot','leaseEpoch'], 'character/release':['slot','leaseEpoch','requestId'], 'character/resume':['slot','leaseEpoch'] };
function normalize(raw){
 const r=clone(raw);ensure(typeof canonical(r)==='string'&&Buffer.byteLength(canonical(r))<=16384&&r?.protocolVersion===1,'fatal','INVALID_PAYLOAD');
 if(r.op==='session/open'){ensure(exact(r,['op','protocolVersion','worldId','requestId'])&&opaque(r.worldId)&&opaque(r.requestId),'fatal','INVALID_PAYLOAD');return r;}
 ensure(Object.hasOwn(keysFor,r.op)&&exact(r,['op','protocolVersion','playSessionId','worldGeneration',...keysFor[r.op]])&&uuid(r.playSessionId)&&decimal(r.worldGeneration),'fatal','INVALID_PAYLOAD');
 if(Object.hasOwn(r,'slot'))ensure(r.slot===0||r.slot===1,'fatal','INVALID_PAYLOAD');
 if(Object.hasOwn(r,'leaseEpoch'))ensure(decimal(r.leaseEpoch),'fatal','INVALID_PAYLOAD');if(Object.hasOwn(r,'requestId'))ensure(opaque(r.requestId),'fatal','INVALID_PAYLOAD');return r;
}
function mapFailure(e){
 if(e instanceof Fault)return e;
 if(e?.code==='57014')return new Fault('retryable','TIMEOUT');
 if(['40001','40P01','55P03','23505'].includes(e?.code))return new Fault('retryable','TRANSACTION_ABORTED');
 if(typeof e?.code==='string'&&/^(22|23|42)/.test(e.code))return new Fault('fatal','WORLD_HELD');
 return new Fault('retryable','TEMPORARY_UNAVAILABLE');
}
const live=(s,now)=>s.play_session_id!==null&&s.auth_session_id!==null&&s.expires_ms!==null&&n(s.expires_ms)>now;
const ours=(s,p,a)=>s.play_session_id===p&&s.auth_session_id===a;
function view(kind,g,p,a,now,slots,extra={}){
 return {kind,protocolVersion:1,playSessionId:p,worldGeneration:g,serverTimeMs:now,slots:slots.map(s=>({slot:s.slot,characterId:s.actor_id,available:!live(s,now),ownedByThisSession:live(s,now)&&ours(s,p,a)})),...extra};
}
const leaseFields=s=>({slot:s.slot,leaseEpoch:gen(s.lease_epoch),expiresAtServerMs:n(s.expires_ms)});
function checkSaved(saved,g,p,request,lastServer){
 const v=saved.result;ensure(v?.protocolVersion===1&&v.worldGeneration===g&&v.playSessionId===p&&whole(v.serverTimeMs)&&v.serverTimeMs<=lastServer&&Array.isArray(v.slots)&&v.slots.length===2);
 for(let i=0;i<2;i++){const slot=v.slots[i];ensure(exact(slot,['slot','characterId','available','ownedByThisSession'])&&slot.slot===i&&slot.characterId===['ren','calla'][i]&&typeof slot.available==='boolean'&&typeof slot.ownedByThisSession==='boolean'&&!(slot.available&&slot.ownedByThisSession));}
 const keys=['kind','protocolVersion','playSessionId','worldGeneration','serverTimeMs','slots'];
 if(v.kind==='claimed'){ensure(saved.op==='character/claim'&&exact(v,[...keys,'slot','leaseEpoch','expiresAtServerMs'])&&(v.slot===0||v.slot===1)&&v.slot===request.slot&&decimal(v.leaseEpoch)&&whole(v.expiresAtServerMs)&&v.expiresAtServerMs>v.serverTimeMs&&v.expiresAtServerMs<=v.serverTimeMs+30000&&v.slots[v.slot].ownedByThisSession&&!v.slots[v.slot].available);}
 else if(v.kind==='opened'||v.kind==='released'){ensure(saved.op===(v.kind==='opened'?'session/open':'character/release')&&exact(v,keys));}
 else if(v.kind==='conflict'){ensure(saved.op!=='session/open'&&exact(v,[...keys,'code'])&&['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE'].includes(v.code));}
 else deny('fatal','WORLD_HELD');return clone(v);
}
// Internal only. Production factory uses exact qualified kernel gate; separate isolated test factory.
export function buildTrustedControl({pool,verifyBearer,ownerId,qualification}){
 if(!uuid(ownerId)||typeof verifyBearer!=='function'||typeof pool?.connect!=='function'||typeof qualification!=='function')throw Error('INVALID_TRUSTED_CONFIGURATION');
 return Object.freeze({async handle({bearer,proof,request}){
  let r;let worldGeneration=decimal(request?.worldGeneration)?request.worldGeneration:'0';
  try{r=normalize(request);}catch{return wire('fatal',worldGeneration,'INVALID_PAYLOAD');}
  try{if(qualification()!==true)return wire('fatal',worldGeneration,'WORLD_HELD');}catch{return wire('fatal',worldGeneration,'WORLD_HELD');}
  let auth;
  try{
   ensure(typeof bearer==='string'&&bearer.length>0&&bearer.length<=16384,'fatal','UNAUTHORIZED');auth=await verifyBearer(bearer);
   ensure(auth?.verified===true&&auth.userId===ownerId&&uuid(auth.authSessionId)&&whole(auth.expiresAtMs),'fatal','UNAUTHORIZED');auth=Object.freeze({...auth});
   ensure(typeof proof==='string'&&/^[A-Za-z0-9_-]{43}$/.test(proof)&&Buffer.from(proof,'base64url').toString('base64url')===proof,'fatal','UNAUTHORIZED');
  }catch(e){return e?.code==='TEMPORARY_UNAVAILABLE'?wire('retryable',worldGeneration,'TEMPORARY_UNAVAILABLE'):wire('fatal',worldGeneration,'UNAUTHORIZED');}
  let db,begin=false,beginAttempt=false,beginConfirmed=false,discard=false,commitAttempt=false;
  try{
   db=await pool.connect();beginAttempt=true;await db.query('BEGIN');begin=true;beginConfirmed=true;await db.query("SELECT set_config('mv_sf1_stage.owner_id',$1,true)",[auth.userId]);await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[auth.userId,JSON.stringify({sub:auth.userId,session_id:auth.authSessionId,role:'authenticated',exp:auth.expiresAtMs/1000})]);await db.query("SET LOCAL lock_timeout='500ms'");await db.query("SET LOCAL statement_timeout='2s'");
   let world=r.worldId;
   const opening=r.op==='session/open';if(opening)ensure(world==='miniverse-stage','fatal','UNAUTHORIZED');
   if(!opening){const hint=await db.query('/* control_session_hint */ SELECT world_id FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND generation=$2 AND play_session_id=$3 AND auth_session_id=$4 LIMIT 2',[auth.userId,r.worldGeneration,r.playSessionId,auth.authSessionId]);ensure(hint.rows.length===1&&opaque(hint.rows[0].world_id),'fatal','UNAUTHORIZED');world=hint.rows[0].world_id;ensure(world==='miniverse-stage','fatal','UNAUTHORIZED');}
   const gate=(await db.query('/* control_lock_gate */ SELECT gate_state,active_generation FROM mv_sf1_stage.world_gate WHERE owner_id=$1 AND world_id=$2 FOR UPDATE',[auth.userId,world])).rows;
   ensure(gate.length===1,'fatal','UNAUTHORIZED');
   if(opening){ensure(gate[0].gate_state==='active'&&gate[0].active_generation!==null,'fatal','WORLD_HELD');worldGeneration=gen(gate[0].active_generation);}
   const scope=[auth.userId,world,worldGeneration];const rowSet=(await db.query("/* control_lock_generation */ SELECT *,encode(state_hash,'hex') AS state_sha FROM mv_sf1_stage.generation WHERE owner_id=$1 AND world_id=$2 AND generation=$3 FOR UPDATE",scope)).rows;
   ensure(rowSet.length===1,'fatal','UNAUTHORIZED');const row=rowSet[0];
   const slots=(await db.query('/* control_lock_slots */ SELECT slot,actor_id,lease_epoch,play_session_id,auth_session_id,expires_ms FROM mv_sf1_stage.character_slot WHERE owner_id=$1 AND world_id=$2 AND generation=$3 ORDER BY slot FOR UPDATE',scope)).rows;
   ensure(slots.length===2&&slots[0].slot===0&&slots[0].actor_id==='ren'&&slots[1].slot===1&&slots[1].actor_id==='calla');
   for(const slot of slots){gen(slot.lease_epoch);ensure((slot.play_session_id===null&&slot.auth_session_id===null&&slot.expires_ms===null)||(uuid(slot.play_session_id)&&uuid(slot.auth_session_id)&&whole(n(slot.expires_ms))));}
   const sessionArgs=[...scope,auth.authSessionId];
   const sessions=(await db.query("/* control_lock_session */ SELECT play_session_id,auth_session_id,encode(proof_hash,'hex') AS proof_sha FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND auth_session_id=$4 FOR UPDATE",sessionArgs)).rows;
   ensure(sessions.length<=1);let p=sessions[0]?.play_session_id;
   if(!opening)ensure(p===r.playSessionId,'fatal','UNAUTHORIZED');
   if(p!==undefined)ensure(uuid(p)&&sessions[0].auth_session_id===auth.authSessionId&&hashEqual(sessions[0].proof_sha,proofDigest(auth.userId,world,worldGeneration,auth.authSessionId,p,proof)),'fatal','UNAUTHORIZED');
   const guard=await db.query('/* stage_session_guard */ SELECT mv_sf1_stage_private.lock_verified_session($1::uuid,$2::uuid,$3::bigint) AS active',[auth.userId,auth.authSessionId,auth.expiresAtMs]);ensure(guard.rows.length===1&&guard.rows[0].active===true,'fatal','UNAUTHORIZED');
   const now=n((await db.query('/* control_clock */ SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms')).rows[0]?.now_ms);
   ensure(now<auth.expiresAtMs,'fatal','UNAUTHORIZED');ensure(whole(now+30000));
   const lastServer=n(row.last_server_time_ms);ensure(now>=lastServer,'retryable','TEMPORARY_UNAVAILABLE');
   const finish=async result=>{commitAttempt=true;await db.query('COMMIT');begin=false;return result;};
   const id=Object.hasOwn(r,'requestId')?r.requestId:null;const fingerprint=id!==null?digest(r):null;
   // Read exact historical control receipt only after authenticated original proof. No proof returned.
   if(id!==null&&p!==undefined){const previous=(await db.query("/* control_receipt_lookup */ SELECT play_session_id,auth_session_id,op,encode(fingerprint,'hex') AS fingerprint_sha,result FROM mv_sf1_stage.control_receipt WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND auth_session_id=$4 AND request_id=$5",[...sessionArgs,id])).rows;
    ensure(previous.length<=1);if(previous.length){const old=previous[0];ensure(old.play_session_id===p&&old.auth_session_id===auth.authSessionId,'fatal','UNAUTHORIZED');if(!hashEqual(old.fingerprint_sha,fingerprint))return await finish(view('conflict',worldGeneration,p,auth.authSessionId,now,slots,{code:'REQUEST_ID_REUSE'}));ensure(old.op===r.op);return await finish(checkSaved(old,worldGeneration,p,r,lastServer));}}
   ensure(gate[0].gate_state==='active','fatal','WORLD_HELD');if(gen(gate[0].active_generation)!==worldGeneration)return await finish(wire('conflict',worldGeneration,'STALE_WORLD_GENERATION'));
   ensure(row.protocol_version===1&&row.simulation_version===1,'fatal','INCOMPATIBLE_VERSION');
   const oldStorage=n(row.storage_revision),oldTick=n(row.current_tick),oldCommand=n(row.command_revision),oldEvent=n(row.event_sequence);ensure(whole(oldStorage+1)&&oldCommand<=oldEvent);
   let snapshot=clone(row.state);try{validateSharedWorld(snapshot);}catch{deny('fatal','WORLD_HELD');}
   ensure(hashEqual(row.state_sha,digest(snapshot))&&snapshot.worldId===world&&snapshot.tick===oldTick&&snapshot.commandRevision===oldCommand&&snapshot.storageRevision===oldStorage);
   let anchorTick=n(row.anchor_tick),anchorMs=n(row.anchor_server_time_ms),activeUntil=n(row.active_until_ms),running=row.running;
   ensure(now>=anchorMs,'retryable','TEMPORARY_UNAVAILABLE');ensure(typeof running==='boolean'&&anchorTick<=oldTick&&anchorMs<=lastServer);
   // Server-issued grants remain valid until strict expiry; external session revocation race is held for production.
   const maxExpiry=()=>Math.max(-1,...slots.filter(s=>s.expires_ms!==null).map(s=>n(s.expires_ms)));
   const liveUntil=()=>Math.max(-1,...slots.filter(s=>live(s,now)).map(s=>n(s.expires_ms)));
   if(running){ensure(activeUntil===maxExpiry()&&activeUntil>=anchorMs&&activeUntil<=lastServer+30000);const trustedHorizon=anchorTick+Math.floor(Math.max(0,Math.min(lastServer,activeUntil)-anchorMs)/50);ensure(whole(trustedHorizon)&&oldTick<=trustedHorizon);}
   else ensure(liveUntil()===-1&&activeUntil<=lastServer&&anchorTick===oldTick);
   // Decide stale fence/ownership before time mutation; explicit valid demand settles clock before admission.
   const slot=r.slot!==undefined?slots[r.slot]:null;
   let conflictCode;
   if(r.op==='character/claim'){
    if(slots.some(s=>live(s,now)&&s.auth_session_id===auth.authSessionId&&(!ours(s,p,auth.authSessionId)||s.slot!==r.slot)))conflictCode='SESSION_ALREADY_CLAIMED';
    else if(live(slot,now)&&!ours(slot,p,auth.authSessionId))conflictCode='CHARACTER_BUSY';
   }else if(!opening&&r.op!=='character/available'){
    if(!live(slot,now)||!ours(slot,p,auth.authSessionId)||gen(slot.lease_epoch)!==r.leaseEpoch)conflictCode='STALE_LEASE';
   }
   let watermarkWritten=false;
   const persistWatermark=async()=>{if(watermarkWritten||now===lastServer)return;const u=await db.query('/* control_watermark_cas */ UPDATE mv_sf1_stage.generation SET last_server_time_ms=$4 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND storage_revision=$5 AND last_server_time_ms=$6',[...scope,now,oldStorage,lastServer]);ensure(u.rowCount===1,'retryable','TRANSACTION_ABORTED');watermarkWritten=true;};
   const insertReceipt=async(result)=>{await persistWatermark();const v=await db.query("/* control_receipt_insert */ INSERT INTO mv_sf1_stage.control_receipt(owner_id,world_id,generation,auth_session_id,play_session_id,request_id,fingerprint,op,result) VALUES ($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8,$9::jsonb)",[...scope,auth.authSessionId,p,id,fingerprint,r.op,JSON.stringify(result)]);ensure(v.rowCount===1,'retryable','TRANSACTION_ABORTED');};
   // Exact terminal request-ID conflict is durable, so the same ID cannot unexpectedly claim later.
   // Client must issue a fresh requestId after new availability decision. Retryable continuation is not archived.
   if(conflictCode){const result=view('conflict',worldGeneration,p,auth.authSessionId,now,slots,{code:conflictCode});if(id!==null)await insertReceipt(result);return await finish(result);}
   let changed=false;
   const saveClock=async()=>{if(!changed)return;
    const next={...snapshot,storageRevision:oldStorage+1};try{validateSharedWorld(next);}catch{deny('fatal','WORLD_HELD');}
    ensure(Buffer.byteLength(canonical(next),'utf8')<=262144);const update=await db.query("/* control_world_cas */ UPDATE mv_sf1_stage.generation SET state=$4::jsonb,state_hash=decode($5,'hex'),current_tick=$6,command_revision=$7,event_sequence=$8,storage_revision=$9,anchor_tick=$10,anchor_server_time_ms=$11,running=$12,active_until_ms=$13,last_server_time_ms=$14 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND storage_revision=$15",[...scope,JSON.stringify(next),digest(next),next.tick,next.commandRevision,oldEvent,next.storageRevision,anchorTick,anchorMs,running,activeUntil,now,oldStorage]);ensure(update.rowCount===1,'retryable','TRANSACTION_ABORTED');watermarkWritten=true;};
   if(running){
    const horizon=Math.min(now,activeUntil),target=Math.max(oldTick,anchorTick+Math.floor(Math.max(0,horizon-anchorMs)/50));ensure(whole(target));const due=target-oldTick,count=Math.min(due,100);
    try{for(let i=0;i<count;i++)snapshot=validateSharedWorld(advancePortableTick(snapshot));}catch{deny('fatal','WORLD_HELD');}
    if(count>0){anchorMs+=(snapshot.tick-anchorTick)*50;anchorTick=snapshot.tick;ensure(whole(anchorMs)&&anchorMs<=horizon);changed=true;}
    if(due>count){await saveClock();return await finish(wire('retryable',worldGeneration,'AUTHORITY_BUSY'));}
    if(now>=activeUntil){running=false;anchorTick=snapshot.tick;anchorMs=now;activeUntil=now;changed=true;}
   }
   if(opening&&p===undefined){p=randomUUID();ensure(uuid(p)&&p!==auth.authSessionId);
    const inserted=await db.query("/* control_session_insert */ INSERT INTO mv_sf1_stage.play_session(owner_id,world_id,generation,play_session_id,auth_session_id,proof_hash,created_ms) VALUES ($1,$2,$3,$4,$5,decode($6,'hex'),$7)",[...scope,p,auth.authSessionId,proofDigest(auth.userId,world,worldGeneration,auth.authSessionId,p,proof),now]);ensure(inserted.rowCount===1,'retryable','TRANSACTION_ABORTED');
   }
   const writeSlot=async(s,newEpoch,play,authId,expiry)=>{const priorEpoch=gen(s.lease_epoch);const u=await db.query('/* control_slot_cas */ UPDATE mv_sf1_stage.character_slot SET lease_epoch=$5,play_session_id=$6,auth_session_id=$7,expires_ms=$8 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND slot=$4 AND lease_epoch=$9 AND play_session_id IS NOT DISTINCT FROM $10::uuid AND auth_session_id IS NOT DISTINCT FROM $11::uuid AND expires_ms IS NOT DISTINCT FROM $12::bigint',[...scope,s.slot,newEpoch,play,authId,expiry,priorEpoch,s.play_session_id,s.auth_session_id,s.expires_ms]);ensure(u.rowCount===1,'retryable','TRANSACTION_ABORTED');Object.assign(s,{lease_epoch:newEpoch,play_session_id:play,auth_session_id:authId,expires_ms:expiry});};
   let kind,extra={};
   if(opening)kind='opened';else if(r.op==='character/available')kind='available';else if(r.op==='character/resume'){kind='resumed';extra=leaseFields(slot);}else if(r.op==='character/claim'){
    if(!live(slot,now)){
     // Unique auth/play holder constraints cover expired rows too. Clear only own expired other-slot tuple, no control resurrection.
     for(const other of slots)if(other.slot!==slot.slot&&ours(other,p,auth.authSessionId)&&!live(other,now))await writeSlot(other,gen(other.lease_epoch),null,null,null);
     await writeSlot(slot,epochInc(slot.lease_epoch),p,auth.authSessionId,now+30000);changed=true;
    }kind='claimed';extra=leaseFields(slot);
   }else if(r.op==='character/heartbeat'){await writeSlot(slot,gen(slot.lease_epoch),p,auth.authSessionId,now+30000);kind='renewed';extra=leaseFields(slot);changed=true;}
   else{await writeSlot(slot,epochInc(slot.lease_epoch),null,null,null);kind='released';changed=true;}
   // Re-anchor only on genuine activation after old interval settled; otherwise maintain uninterrupted clock.
   if(['claimed','renewed','released'].includes(kind)){
    const until=liveUntil();if(until===-1){if(running){running=false;anchorTick=snapshot.tick;anchorMs=now;activeUntil=now;changed=true;}}
    else if(!running){running=true;anchorTick=snapshot.tick;anchorMs=now;activeUntil=until;changed=true;}
    else if(activeUntil!==until){activeUntil=until;changed=true;}
   }
   await saveClock();const result=view(kind,worldGeneration,p,auth.authSessionId,now,slots,extra);if(id!==null)await insertReceipt(result);return await finish(result);
  }catch(e){if(begin)try{await db.query('ROLLBACK');begin=false;}catch{discard=true;}if(commitAttempt||(beginAttempt&&!beginConfirmed))discard=true;const f=mapFailure(e);return wire(f.kind,worldGeneration,f.code);}
  finally{if(db)try{db.release(discard?Error('DISCARD_CONNECTION'):undefined);}catch{}}
 }});
}
