// SOURCE ONLY: PostgreSQL world/sync seam, exact pinned protocol REV7.
// Runtime wrapper requires qualified kernel; never use this internal constructor directly in live server.
import {createHash,timingSafeEqual} from 'node:crypto';
import {proofDigest} from './command-service-internal.mjs';
import {canonical,opaque,validateCommand,validateReceipt} from './contract-validation.mjs';
import {validateSharedWorld} from './shared-farm-server-model.mjs';
import {advancePortableTick} from './portable-kernel.mjs';
const whole=x=>Number.isSafeInteger(x)&&x>=0,uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const sha=x=>createHash('sha256').update(canonical(x),'utf8').digest('hex'),clone=structuredClone;
const hashEqual=(a,b)=>typeof a==='string'&&/^[0-9a-f]{64}$/.test(a)&&typeof b==='string'&&/^[0-9a-f]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
class Fault extends Error{constructor(kind,code){super(code);this.kind=kind;this.code=code}}
const require=(ok,kind='fatal',code='WORLD_HELD')=>{if(!ok)throw new Fault(kind,code);};
const n=x=>{if(typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x))x=Number(x);require(whole(x));return x;};
const errorWire=(g,kind,code)=>({kind,protocolVersion:1,worldGeneration:g,code});
const map=e=>e instanceof Fault?e:e?.code==='57014'?new Fault('retryable','TIMEOUT'):['40001','40P01','55P03','23505'].includes(e?.code)?new Fault('retryable','TRANSACTION_ABORTED'):typeof e?.code==='string'&&/^(22|23|42|0A)/.test(e.code)?new Fault('fatal','WORLD_HELD'):new Fault('retryable','TEMPORARY_UNAVAILABLE');
function verifyEvent(row,scope,expected){
 const {command,exact_result:res}=row;
 require(exact(res,['kind','protocolVersion','worldGeneration','receipt','eventSequence','storageRevision'])&&res.kind==='committed'&&res.protocolVersion===1&&res.worldGeneration===scope[2]&&res.eventSequence===expected&&res.storageRevision===n(row.storage_revision)&&n(row.event_sequence)===expected);
 try{validateCommand(command);validateReceipt(res.receipt)}catch{throw new Fault('fatal','WORLD_HELD')}
 require(command.id===row.command_id&&command.id===res.receipt.commandId&&command.worldId===scope[1]&&command.actorId===row.actor_id&&['ren','calla'].includes(row.actor_id)&&command.type!=='core/select-character'&&res.receipt.appliedTick===n(row.applied_tick)&&res.receipt.commandRevision===n(row.command_revision));
 return {worldGeneration:scope[2],eventSequence:expected,appliedTick:res.receipt.appliedTick,actorId:row.actor_id,command:clone(command),receipt:clone(res.receipt)};
}
export function buildSyncService({pool,verifyBearer,ownerId,qualified}){
 if(!uuid(ownerId)||typeof pool?.connect!=='function'||typeof verifyBearer!=='function'||typeof qualified!=='function')throw Error('INVALID_TRUSTED_CONFIGURATION');
 return Object.freeze({async handle({bearer,proof,request}){
  const g=dec(request?.worldGeneration)?request.worldGeneration:'0';let r;
  try{r=clone(request);require(exact(r,['op','protocolVersion','playSessionId','worldGeneration','afterEventSequence'])&&r.op==='world/sync'&&r.protocolVersion===1&&uuid(r.playSessionId)&&dec(r.worldGeneration)&&whole(r.afterEventSequence),'fatal','INVALID_PAYLOAD');}catch{return errorWire(g,'fatal','INVALID_PAYLOAD')}
  try{if(qualified()!==true)return errorWire(g,'fatal','WORLD_HELD')}catch{return errorWire(g,'fatal','WORLD_HELD')}
  let a;try{require(typeof bearer==='string'&&bearer.length>0&&bearer.length<=16384,'fatal','UNAUTHORIZED');a=await verifyBearer(bearer);require(a?.verified===true&&a.userId===ownerId&&uuid(a.authSessionId)&&whole(a.expiresAtMs),'fatal','UNAUTHORIZED');a=Object.freeze({...a});require(typeof proof==='string'&&/^[A-Za-z0-9_-]{43}$/.test(proof)&&Buffer.from(proof,'base64url').toString('base64url')===proof,'fatal','UNAUTHORIZED')}catch(e){return e?.code==='TEMPORARY_UNAVAILABLE'?errorWire(g,'retryable','TEMPORARY_UNAVAILABLE'):errorWire(g,'fatal','UNAUTHORIZED')}
  let db,begin=false,beginAttempt=false,commitAttempt=false,discard=false;
  try{
   db=await pool.connect();beginAttempt=true;await db.query('BEGIN');begin=true;beginAttempt=false;await db.query("SELECT set_config('mv_sf1_stage.owner_id',$1,true)",[a.userId]);await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[a.userId,JSON.stringify({sub:a.userId,session_id:a.authSessionId,role:'authenticated',exp:a.expiresAtMs/1000})]);await db.query("SET LOCAL lock_timeout='500ms'");await db.query("SET LOCAL statement_timeout='2s'");
   const identity=[a.userId,r.worldGeneration,r.playSessionId,a.authSessionId];
   const hint=await db.query('/* session_hint */ SELECT world_id FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND generation=$2 AND play_session_id=$3 AND auth_session_id=$4 LIMIT 2',identity);
   require(hint.rows.length===1&&opaque(hint.rows[0].world_id),'fatal','UNAUTHORIZED');const world=hint.rows[0].world_id,scope=[a.userId,world,g];require(world==='miniverse-stage','fatal','UNAUTHORIZED');
   const gate=await db.query('/* lock_gate */ SELECT gate_state,active_generation FROM mv_sf1_stage.world_gate WHERE owner_id=$1 AND world_id=$2 FOR UPDATE',scope.slice(0,2));require(gate.rows.length===1,'fatal','UNAUTHORIZED');
   const gr=await db.query("/* lock_generation */ SELECT *,encode(state_hash,'hex') AS state_sha FROM mv_sf1_stage.generation WHERE owner_id=$1 AND world_id=$2 AND generation=$3 FOR UPDATE",scope);require(gr.rows.length===1,'fatal','UNAUTHORIZED');const row=gr.rows[0];
   const ss=await db.query('/* lock_slots */ SELECT slot,actor_id,lease_epoch,play_session_id,auth_session_id,expires_ms FROM mv_sf1_stage.character_slot WHERE owner_id=$1 AND world_id=$2 AND generation=$3 ORDER BY slot FOR UPDATE',scope);
   require(ss.rows.length===2&&ss.rows[0].slot===0&&ss.rows[0].actor_id==='ren'&&ss.rows[1].slot===1&&ss.rows[1].actor_id==='calla');
   const sr=await db.query("/* lock_session */ SELECT play_session_id,auth_session_id,last_client_sequence,encode(proof_hash,'hex') AS proof_sha FROM mv_sf1_stage.play_session WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND play_session_id=$4 AND auth_session_id=$5 FOR UPDATE",[...scope,r.playSessionId,a.authSessionId]);
   require(sr.rows.length===1&&sr.rows[0].play_session_id===r.playSessionId&&sr.rows[0].auth_session_id===a.authSessionId&&hashEqual(sr.rows[0].proof_sha,proofDigest(a.userId,world,g,a.authSessionId,r.playSessionId,proof)),'fatal','UNAUTHORIZED');
   const guard=await db.query('/* stage_session_guard */ SELECT mv_sf1_stage_private.lock_verified_session($1::uuid,$2::uuid,$3::bigint) AS active',[a.userId,a.authSessionId,a.expiresAtMs]);require(guard.rows.length===1&&guard.rows[0].active===true,'fatal','UNAUTHORIZED');
   const t=await db.query('/* authoritative_clock */ SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms');const now=n(t.rows[0]?.now_ms);
   require(now<a.expiresAtMs,'fatal','UNAUTHORIZED');require(gate.rows[0].gate_state==='active','fatal','WORLD_HELD');require(String(gate.rows[0].active_generation)===g,'conflict','STALE_WORLD_GENERATION');require(row.protocol_version===1&&row.simulation_version===1,'fatal','INCOMPATIBLE_VERSION');
   const oldStorage=n(row.storage_revision),oldEvent=n(row.event_sequence),oldCommand=n(row.command_revision),oldTick=n(row.current_tick);
   require(oldCommand<=oldEvent,'fatal','WORLD_HELD');
   require(r.afterEventSequence<=oldEvent,'fatal','INVALID_PAYLOAD');
   let snapshot=clone(row.state);try{validateSharedWorld(snapshot)}catch{throw new Fault('fatal','WORLD_HELD')}
   require(hashEqual(row.state_sha,sha(snapshot))&&snapshot.worldId===world&&snapshot.tick===oldTick&&snapshot.commandRevision===oldCommand&&snapshot.storageRevision===oldStorage);
   let anchorTick=n(row.anchor_tick),anchorMs=n(row.anchor_server_time_ms),until=n(row.active_until_ms),running=row.running;
   const lastServer=n(row.last_server_time_ms);require(now>=lastServer&&now>=anchorMs,'retryable','TEMPORARY_UNAVAILABLE');require(typeof running==='boolean'&&anchorTick<=oldTick&&lastServer>=anchorMs,'fatal','WORLD_HELD');
   const historicalTarget=anchorTick+Math.floor(Math.max(0,Math.min(lastServer,until)-anchorMs)/50);require(running?whole(historicalTarget)&&oldTick<=historicalTarget:anchorTick===oldTick,'fatal','WORLD_HELD');
   const live=ss.rows.filter(x=>x.play_session_id!==null&&x.auth_session_id!==null&&x.expires_ms!==null&&n(x.expires_ms)>now);
   const maxExpiry=live.length?Math.max(...live.map(x=>n(x.expires_ms))):null;
   require(!running?live.length===0:until>=anchorMs&&until<=now+30000&&(live.length?until===maxExpiry:until<=now),'fatal','WORLD_HELD');
   let due=running?Math.max(0,anchorTick+Math.floor(Math.max(0,Math.min(now,until)-anchorMs)/50)-oldTick):0;
   require(whole(due));const count=Math.min(due,100);
   for(let i=0;i<count;i++){try{snapshot=validateSharedWorld(advancePortableTick(snapshot))}catch{throw new Fault('fatal','WORLD_HELD')}}
   let dirty=count>0;
   if(running&&due<=100&&now>=until){running=false;until=now;anchorTick=snapshot.tick;anchorMs=now;dirty=true;}
   else if(running&&count>0){anchorMs+= (snapshot.tick-anchorTick)*50;anchorTick=snapshot.tick;}
   if(dirty){
    require(whole(oldStorage+1));snapshot={...snapshot,storageRevision:oldStorage+1};validateSharedWorld(snapshot);
    require(Buffer.byteLength(canonical(snapshot),'utf8')<=262144);
    const up=await db.query("/* sync_world_cas */ UPDATE mv_sf1_stage.generation SET state=$4::jsonb,state_hash=decode($5,'hex'),current_tick=$6,storage_revision=$7,anchor_tick=$8,anchor_server_time_ms=$9,running=$10,active_until_ms=$11,last_server_time_ms=$12 WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND storage_revision=$13",[...scope,JSON.stringify(snapshot),sha(snapshot),snapshot.tick,snapshot.storageRevision,anchorTick,anchorMs,running,until,now,oldStorage]);
    require(up.rowCount===1,'retryable','TRANSACTION_ABORTED');
   }
   if(due>100){commitAttempt=true;await db.query('COMMIT');begin=false;return errorWire(g,'retryable','AUTHORITY_BUSY');}
   const clock={anchorTick,anchorServerTimeMs:anchorMs,running,activeUntilMs:until,simulationVersion:1};
   const slots=ss.rows.map(x=>({slot:x.slot,characterId:x.actor_id,available:!live.includes(x),ownedByThisSession:live.includes(x)&&x.play_session_id===r.playSessionId&&x.auth_session_id===a.authSessionId}));
   const view={protocolVersion:1,worldGeneration:g,playSessionId:r.playSessionId,serverTimeMs:now,slots};
   let result;const gap=oldEvent-r.afterEventSequence;
   if(r.afterEventSequence>0&&gap<=1000){
    const rows=await db.query('/* sync_events */ SELECT event_sequence,command_id,actor_id,applied_tick,command_revision,storage_revision,command,exact_result FROM mv_sf1_stage.command_event WHERE owner_id=$1 AND world_id=$2 AND generation=$3 AND event_sequence>$4 ORDER BY event_sequence LIMIT 1000',[...scope,r.afterEventSequence]);
    if(rows.rows.length===gap&&rows.rows.every((x,i)=>n(x.event_sequence)===r.afterEventSequence+i+1)){
     const events=rows.rows.map((x,i)=>{require(n(x.storage_revision)<=snapshot.storageRevision&&n(x.applied_tick)<=snapshot.tick&&n(x.command_revision)<=snapshot.commandRevision);return verifyEvent(x,scope,r.afterEventSequence+i+1)});
     // Never expose other player's session or auth identifiers.
     result={kind:'events',...view,afterEventSequence:r.afterEventSequence,eventSequence:oldEvent,currentTick:snapshot.tick,storageRevision:snapshot.storageRevision,clock,events};
    }
   }
   if(!result){
    // Hash the current durable snapshot and clock envelope, not the raw state_hash alone.
    // No checkpoint is advertised as persisted here; checkpoint retention is a separate transaction lane.
    const envelope={worldId:world,worldGeneration:g,completedTick:snapshot.tick,lastEventSequence:oldEvent,commandRevision:snapshot.commandRevision,storageRevision:snapshot.storageRevision,snapshot,clock,simulationVersion:1,contentVersion:snapshot.contentVersion};
    result={kind:'snapshot',...view,snapshot,eventSequence:oldEvent,storageRevision:snapshot.storageRevision,checkpointHash:sha(envelope),clock};
   }
   commitAttempt=true;await db.query('COMMIT');begin=false;return result;
  }catch(e){if(begin)try{await db.query('ROLLBACK');begin=false}catch{discard=true}if(commitAttempt||beginAttempt)discard=true;const f=map(e);return errorWire(g,f.kind,f.code)}
  finally{if(db)try{db.release(discard?Error('DISCARD_CONNECTION'):undefined)}catch{}}
 }});
}
