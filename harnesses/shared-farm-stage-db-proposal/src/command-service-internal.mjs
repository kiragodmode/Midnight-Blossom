// Trusted transaction seam only. Production entry supplies pinned qualification; no HTTP deployment.
import {createHash,timingSafeEqual} from 'node:crypto';
import {canonical,opaque,validateCommand,validateReceipt} from './contract-validation.mjs';
import {validateSharedWorld} from './shared-farm-server-model.mjs';
import {applyPortableCommand,advancePortableTick} from './portable-kernel.mjs';
const whole=x=>Number.isSafeInteger(x)&&x>=0, clone=structuredClone;
const exact=(v,required,opt=[])=>v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||opt.includes(k));
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const digest=x=>createHash('sha256').update(canonical(x),'utf8').digest('hex');
const lengthPrefix=x=>{const b=Buffer.isBuffer(x)?x:Buffer.from(x,'utf8');const n=Buffer.alloc(4);n.writeUInt32BE(b.length);return Buffer.concat([n,b]);};
export function proofDigest(owner,world,gen,auth,play,rawProof){
 if(!uuid(owner)||!uuid(auth)||!uuid(play)||!opaque(world)||!decimal(gen)||typeof rawProof!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(rawProof))throw Error('PROOF_INVALID');
 const bytes=Buffer.from(rawProof,'base64url');if(bytes.length!==32||bytes.toString('base64url')!==rawProof)throw Error('PROOF_INVALID');
 return createHash('sha256').update(Buffer.concat(['mv-sf1-play-proof-v1',owner,world,gen,auth,play,bytes].map(lengthPrefix))).digest('hex');
}
const hashEqual=(a,b)=>typeof a==='string'&&/^[0-9a-f]{64}$/.test(a)&&typeof b==='string'&&/^[0-9a-f]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
class Fault extends Error{constructor(kind,code){super(code);this.kind=kind;this.code=code;}}
const deny=(kind,code)=>{throw new Fault(kind,code);};
const ensure=(v,kind='fatal',code='WORLD_HELD')=>{if(!v)deny(kind,code);};
const n=x=>{if(typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x))x=Number(x);ensure(whole(x));return x;};
const gen=x=>{const g=String(x);ensure(decimal(g));return g;};
function req(raw){
 const r=clone(raw);ensure(typeof canonical(r)==='string'&&Buffer.byteLength(canonical(r))<=16384,'fatal','INVALID_PAYLOAD');
 ensure(r?.protocolVersion===1&&uuid(r.playSessionId)&&decimal(r.worldGeneration),'fatal','INVALID_PAYLOAD');
 if(r.op==='world/receipt')ensure(exact(r,['op','protocolVersion','playSessionId','worldGeneration','commandId'])&&opaque(r.commandId),'fatal','INVALID_PAYLOAD');
 else if(r.op==='world/command'){
  ensure(exact(r,['op','protocolVersion','playSessionId','worldGeneration','leaseEpoch','clientSequence','command'])&&decimal(r.leaseEpoch)&&whole(r.clientSequence),'fatal','INVALID_PAYLOAD');
  try{validateCommand(r.command);}catch{deny('fatal','INVALID_PAYLOAD');}
  ensure(['ren','calla'].includes(r.command.actorId)&&r.command.type!=='core/select-character','fatal','INVALID_PAYLOAD');
 }else deny('fatal','INVALID_PAYLOAD');return r;
}
const wire=(kind,worldGeneration,code)=>({kind,protocolVersion:1,worldGeneration,code});
const seen=(r,g,id,watermark)=>{
 const x=r.exact_result;ensure(exact(x,['kind','protocolVersion','worldGeneration','receipt','eventSequence','storageRevision'])&&x.kind==='committed'&&x.protocolVersion===1&&x.worldGeneration===g&&whole(x.eventSequence)&&whole(x.storageRevision));
 try{validateReceipt(x.receipt);}catch{deny('fatal','WORLD_HELD');}ensure(x.eventSequence<=n(watermark.event_sequence)&&x.storageRevision<=n(watermark.storage_revision)&&x.receipt.appliedTick<=n(watermark.current_tick)&&x.receipt.commandRevision<=n(watermark.command_revision));ensure(x.receipt.commandId===id&&r.command_id===id&&x.eventSequence===n(r.event_sequence)&&x.storageRevision===n(r.storage_revision)&&x.receipt.appliedTick===n(r.applied_tick)&&x.receipt.commandRevision===n(r.command_revision));return {...clone(x),kind:'duplicate'};
};
const failMap=e=>{
 if(e instanceof Fault)return e;
 const code=e?.code;
 if(code==='57014')return new Fault('retryable','TIMEOUT');
 if(['40001','40P01','55P03','23505'].includes(code))return new Fault('retryable','TRANSACTION_ABORTED');
 // A persistent schema/integrity/permission fault is not transient. An
 // ambiguous network COMMIT stays retryable and the exact ID reconciles.
 if(typeof code==='string'&&(/^(22|23|42|0A)/.test(code)||code==='42501'))return new Fault('fatal','WORLD_HELD');
 return new Fault('retryable','TEMPORARY_UNAVAILABLE');
};
// Internal constructor. Exported only to dedicated test factory and qualified production facade;
// do not expose as an HTTP endpoint or accept qualification flag from request/config.
export function buildTrustedService({pool,verifyBearer,ownerId,qualification}){
 if(!uuid(ownerId)||typeof verifyBearer!=='function'||typeof pool?.connect!=='function'||typeof qualification!=='function')throw Error('INVALID_TRUSTED_CONFIGURATION');
 return Object.freeze({async handle({bearer,proof,request}){
  const fallback=decimal(request?.worldGeneration)?request.worldGeneration:'0';let r;
  try{r=req(request);}catch(e){return wire('fatal',fallback,'INVALID_PAYLOAD');}
  // The current pinned kernel is unqualified; fail before contacting auth or DB.
  try{if(qualification()!==true)return wire('fatal',r.worldGeneration,'WORLD_HELD');}catch{return wire('fatal',r.worldGeneration,'WORLD_HELD');}
  let auth;
  try{
   ensure(typeof bearer==='string'&&bearer.length>0&&bearer.length<=16384,'fatal','UNAUTHORIZED');
   // Only a separately trusted verifier returns identity, no request-supplied owner/auth data.
   auth=await verifyBearer(bearer);
   ensure(auth?.verified===true&&auth.userId===ownerId&&uuid(auth.authSessionId)&&whole(auth.expiresAtMs),'fatal','UNAUTHORIZED');
   auth=Object.freeze({...auth});
   ensure(typeof proof==='string'&&/^[A-Za-z0-9_-]{43}$/.test(proof)&&Buffer.from(proof,'base64url').toString('base64url')===proof,'fatal','UNAUTHORIZED');
  }catch(e){return e?.code==='TEMPORARY_UNAVAILABLE'?wire('retryable',r.worldGeneration,'TEMPORARY_UNAVAILABLE'):wire('fatal',r.worldGeneration,'UNAUTHORIZED');}
  let db,begin=false,beginAttempt=false,discard=false,commitAttempt=false;
  try{
   db=await pool.connect();beginAttempt=true;await db.query('BEGIN');begin=true;beginAttempt=false;
   await db.query("SELECT set_config('mv_sf1_stage.owner_id',$1,true)",[auth.userId]);await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[auth.userId,JSON.stringify({sub:auth.userId,session_id:auth.authSessionId,role:'authenticated',exp:auth.expiresAtMs/1000})]);
   await db.query("SET LOCAL lock_timeout='500ms'");await db.query("SET LOCAL statement_timeout='2s'");
   const identity=[auth.userId,r.worldGeneration,r.playSessionId,auth.authSessionId];
   // A hint WITH owner scope inside transaction only. Repeat session verification after locks.
   const hint=await db.query('/* session_hint */ SELECT world_id FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND generation=$2 AND play_session_id=$3 AND auth_session_id=$4 LIMIT 2',identity);
   ensure(hint.rows.length===1&&opaque(hint.rows[0].world_id),'fatal','UNAUTHORIZED');const world=hint.rows[0].world_id;ensure(world==='miniverse-stage','fatal','UNAUTHORIZED');
   if(r.op==='world/command')ensure(r.command.worldId===world,'fatal','UNAUTHORIZED');
   const scope=[auth.userId,world,r.worldGeneration];
   const gate=await db.query('/* lock_gate */ SELECT gate_state,active_generation FROM mv_sf1_stage.world_gate WHERE owner_id=$1 AND world_id=$2 FOR UPDATE',scope.slice(0,2));ensure(gate.rows.length===1,'fatal','UNAUTHORIZED');
   const g=await db.query("/* lock_generation */ SELECT *,encode(state_hash,'hex') AS state_sha FROM mv_sf1_stage.generation WHERE owner_id=$1 AND world_id=$2 AND generation=$3 FOR UPDATE",scope);ensure(g.rows.length===1,'fatal','UNAUTHORIZED');const row=g.rows[0];
   const ss=await db.query('/* lock_slots */ SELECT slot,actor_id,lease_epoch,play_session_id,auth_session_id,expires_ms FROM mv_sf1_stage.character_slot WHERE owner_id=$1 AND world_id=$2 AND generation=$3 ORDER BY slot FOR UPDATE',scope);
   ensure(ss.rows.length===2&&ss.rows[0].slot===0&&ss.rows[0].actor_id==='ren'&&ss.rows[1].slot===1&&ss.rows[1].actor_id==='calla');
   const sessionArgs=[...scope,r.playSessionId,auth.authSessionId];
   const s=await db.query("/* lock_session */ SELECT play_session_id,auth_session_id,last_client_sequence,encode(proof_hash,'hex') AS proof_sha FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND play_session_id=$4 AND auth_session_id=$5 FOR UPDATE",sessionArgs);
   ensure(s.rows.length===1,'fatal','UNAUTHORIZED');const session=s.rows[0];
   ensure(session.play_session_id===r.playSessionId&&session.auth_session_id===auth.authSessionId&&hashEqual(session.proof_sha,proofDigest(auth.userId,world,r.worldGeneration,auth.authSessionId,r.playSessionId,proof)),'fatal','UNAUTHORIZED');
   const guard=await db.query('/* stage_session_guard */ SELECT mv_sf1_stage_private.lock_verified_session($1::uuid,$2::uuid,$3::bigint) AS active',[auth.userId,auth.authSessionId,auth.expiresAtMs]);ensure(guard.rows.length===1&&guard.rows[0].active===true,'fatal','UNAUTHORIZED');
   const t=await db.query('/* authoritative_clock */ SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms');const now=n(t.rows[0]?.now_ms);
   ensure(now<auth.expiresAtMs,'fatal','UNAUTHORIZED');
   const id=r.op==='world/command'?r.command.id:r.commandId;
   const previous=await db.query("/* receipt_lookup */ SELECT command_id,play_session_id,auth_session_id,encode(fingerprint,'hex') AS fingerprint_sha,exact_result,event_sequence,storage_revision,applied_tick,command_revision FROM mv_sf1_stage.command_event WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND command_id=$4",[...scope,id]);
   ensure(previous.rows.length<=1);
   if(previous.rows.length===1){const p=previous.rows[0];ensure(p.auth_session_id===auth.authSessionId&&p.play_session_id===r.playSessionId,'fatal','UNAUTHORIZED');
    if(r.op==='world/command')ensure(hashEqual(p.fingerprint_sha,digest(r)),'conflict','COMMAND_ID_REUSE');
    const result=seen(p,r.worldGeneration,id,row);commitAttempt=true;await db.query('COMMIT');begin=false;return result;
   }
   if(r.op==='world/receipt')deny('fatal','UNAUTHORIZED');
   ensure(gate.rows[0].gate_state==='active','fatal','WORLD_HELD');ensure(gen(gate.rows[0].active_generation)===r.worldGeneration,'conflict','STALE_WORLD_GENERATION');
   ensure(row.protocol_version===1&&row.simulation_version===1,'fatal','INCOMPATIBLE_VERSION');
   const slot=ss.rows.filter(x=>x.play_session_id===r.playSessionId&&x.auth_session_id===auth.authSessionId);
   ensure(slot.length===1,'conflict','STALE_LEASE');const holder=slot[0];
   ensure(holder.actor_id===r.command.actorId,'fatal','UNAUTHORIZED');ensure(gen(holder.lease_epoch)===r.leaseEpoch&&holder.expires_ms!==null&&n(holder.expires_ms)>now,'conflict','STALE_LEASE');
   const oldClient=n(session.last_client_sequence);ensure(whole(oldClient+1)&&r.clientSequence===oldClient+1,'conflict','STALE_CLIENT_SEQUENCE');
   const oldStorage=n(row.storage_revision),oldEvent=n(row.event_sequence),oldCommand=n(row.command_revision),oldTick=n(row.current_tick);
   ensure(whole(oldStorage+1)&&whole(oldEvent+1)&&whole(oldCommand+1)&&oldCommand<=oldEvent);
   let snapshot=clone(row.state);try{validateSharedWorld(snapshot);}catch{deny('fatal','WORLD_HELD');}
   ensure(hashEqual(row.state_sha,digest(snapshot))&&snapshot.worldId===world&&snapshot.tick===oldTick&&snapshot.commandRevision===oldCommand&&snapshot.storageRevision===oldStorage);
   // No client or process clock, and no new authority minted by command service.
   const anchorTick=n(row.anchor_tick),anchorMs=n(row.anchor_server_time_ms),activeUntil=n(row.active_until_ms),lastServer=n(row.last_server_time_ms);
   ensure(now>=lastServer&&now>=anchorMs,'retryable','TEMPORARY_UNAVAILABLE');
   ensure(row.running===true&&anchorTick<=oldTick&&activeUntil>=now&&activeUntil>=anchorMs&&lastServer>=anchorMs,'fatal','WORLD_HELD');
   const historicalTarget=anchorTick+Math.floor(Math.max(0,Math.min(lastServer,activeUntil)-anchorMs)/50);ensure(whole(historicalTarget)&&oldTick<=historicalTarget,'fatal','WORLD_HELD');
   // Control lane must have extended active interval by current verified leases only. No unbounded catch-up.
   const maxExpiry=Math.max(...ss.rows.filter(x=>x.expires_ms!==null&&n(x.expires_ms)>now).map(x=>n(x.expires_ms)));
   ensure(activeUntil===maxExpiry&&activeUntil<=now+30000,'fatal','WORLD_HELD');
   const target=Math.max(oldTick,anchorTick+Math.floor(Math.max(0,Math.min(now,activeUntil)-anchorMs)/50));ensure(whole(target));
   const due=target-oldTick,advance=Math.min(due,100);
   try{for(let i=0;i<advance;i++)snapshot=validateSharedWorld(advancePortableTick(snapshot));}catch{deny('fatal','WORLD_HELD');}
   const save=async(next,eventSeq)=>{next={...next,storageRevision:oldStorage+1};try{validateSharedWorld(next);}catch{deny('fatal','WORLD_HELD');}
    ensure(Buffer.byteLength(canonical(next),'utf8')<=262144);const update=await db.query("/* world_cas */ UPDATE mv_sf1_stage.generation SET state=$4::jsonb,state_hash=decode($5,'hex'),current_tick=$6,command_revision=$7,event_sequence=$8,storage_revision=$9,anchor_tick=$10,anchor_server_time_ms=$11,last_server_time_ms=$12 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND storage_revision=$13",[...scope,JSON.stringify(next),digest(next),next.tick,next.commandRevision,eventSeq,next.storageRevision,anchorTick,anchorMs,now,oldStorage]);ensure(update.rowCount===1,'retryable','TRANSACTION_ABORTED');return next;};
   if(due>100){await save(snapshot,oldEvent);commitAttempt=true;await db.query('COMMIT');begin=false;return wire('retryable',r.worldGeneration,'AUTHORITY_BUSY');}
   let effect;try{effect=applyPortableCommand(snapshot,r.command,Object.freeze({actorId:holder.actor_id,appliedTick:snapshot.tick,eventSequence:oldEvent+1}));validateSharedWorld(effect.snapshot);validateReceipt(effect.receipt);}catch{deny('fatal','WORLD_HELD');}
   ensure(effect.receipt.commandId===id&&effect.receipt.appliedTick===snapshot.tick&&effect.receipt.commandRevision===effect.snapshot.commandRevision);
   const result={kind:'committed',protocolVersion:1,worldGeneration:r.worldGeneration,receipt:clone(effect.receipt),eventSequence:oldEvent+1,storageRevision:oldStorage+1};
   const event=await db.query("/* event_insert */ INSERT INTO mv_sf1_stage.command_event(owner_id,world_id,generation,event_sequence,command_id,fingerprint,play_session_id,auth_session_id,client_sequence,actor_id,applied_tick,command_revision,storage_revision,command,exact_result) VALUES ($1,$2,$3,$4,$5,decode($6,'hex'),$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb)",[...scope,result.eventSequence,id,digest(r),r.playSessionId,auth.authSessionId,r.clientSequence,holder.actor_id,effect.receipt.appliedTick,effect.receipt.commandRevision,result.storageRevision,JSON.stringify(r.command),JSON.stringify(result)]);ensure(event.rowCount===1,'retryable','TRANSACTION_ABORTED');
   const seq=await db.query('/* session_cas */ UPDATE mv_sf1_stage.play_session SET last_client_sequence=$6 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND play_session_id=$4 AND auth_session_id=$5 AND last_client_sequence=$7',[...sessionArgs,r.clientSequence,oldClient]);ensure(seq.rowCount===1,'retryable','TRANSACTION_ABORTED');
   await save(effect.snapshot,result.eventSequence);
   // All changes atomic. No success until commit ack. Ambiguous commit is retryable exact original envelope.
   commitAttempt=true;await db.query('COMMIT');begin=false;return result;
  }catch(e){
   if(begin)try{await db.query('ROLLBACK');begin=false;}catch{discard=true;}
   if(commitAttempt||beginAttempt)discard=true;
   const f=failMap(e);return wire(f.kind,r.worldGeneration,f.code);
  }finally{if(db)try{db.release(discard?Error('DISCARD_CONNECTION'):undefined);}catch{/* already committed result remains durable; pool must discard */}}
 }});
}
