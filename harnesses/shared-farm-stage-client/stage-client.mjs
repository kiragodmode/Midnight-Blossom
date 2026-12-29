// Browser transport state machine proposal; does not deploy, sign in or start timers.
import {buildWorldCommand,buildClaimRequest,buildCommand,validateSharedCommandResult,characterSelectorModel} from './interface.mjs';
const clone=structuredClone, whole=n=>Number.isSafeInteger(n)&&n>=0;
const dec=n=>typeof n==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(n)&&BigInt(n)<=9223372036854775807n;
const opaque=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
const proofOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const slotsOk=s=>Array.isArray(s)&&s.length===2&&s.every((v,i)=>v?.slot===i&&v.characterId===['ren','calla'][i]&&typeof v.available==='boolean'&&typeof v.ownedByThisSession==='boolean'&&!(v.available&&v.ownedByThisSession))&&s.filter(v=>v.ownedByThisSession).length<=1;
const fail=code=>{throw Object.assign(Error(code),{code})};
export function createStageClient({endpoint,ownerId,authSessionId,getAccessToken,storage,fetchImpl=fetch,cryptoImpl=globalThis.crypto,worldId='miniverse-stage',publishableKey}){
 if(new URL(endpoint).protocol!=='https:'||new URL(endpoint).search||new URL(endpoint).hash||!opaque(ownerId)||!opaque(authSessionId)||worldId!=='miniverse-stage'||!storage||!cryptoImpl?.getRandomValues||typeof getAccessToken!=='function'||(publishableKey!==undefined&&(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))))fail('CLIENT_CONFIG');
 const key='mv-stage.v1:'+ownerId+':'+authSessionId+':'+worldId;
 const freshId=()=>Array.from(cryptoImpl.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
 const freshProof=()=>btoa(String.fromCharCode(...cryptoImpl.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
 let state,active=false,stopped=false,busy=false,slots=[],snapshot=null;
 function save(next){if(stopped)fail('CLIENT_HELD');const raw=JSON.stringify(next);try{storage.setItem(key,raw);if(storage.getItem(key)!==raw)fail('PERSISTENCE');}catch{stopped=true;fail('PERSISTENCE');}state=clone(next);}
 try{const raw=storage.getItem(key);if(raw){const v=JSON.parse(raw);if(!v||!proofOk(v.proof)||!opaque(v.openId)||!whole(v.sequence)||(v.play!==null&&(!opaque(v.play)||!dec(v.generation)))||v.pending&&(!v.play||v.pending.playSessionId!==v.play||v.pending.worldGeneration!==v.generation||v.pending.clientSequence!==v.sequence+1))fail('LOCAL_CORRUPT');state=v;}else save({proof:freshProof(),openId:freshId(),play:null,generation:null,sequence:0,lease:null,pending:null,controlPending:null});}catch(e){stopped=true;throw e;}
 const withLock=async fn=>{if(stopped||busy)fail('CLIENT_HELD');busy=true;try{return await fn()}finally{busy=false}};
 const base=op=>({op,protocolVersion:1,playSessionId:state.play,worldGeneration:state.generation});
 async function call(req){
  let token=await getAccessToken();if(typeof token!=='string'||!token)fail('SIGNED_OUT');
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json','X-MiniVerse-Play-Proof':state.proof};
  if(publishableKey)headers.apikey=publishableKey;
  let r;try{r=await fetchImpl(endpoint,{method:'POST',headers,body:JSON.stringify(req),cache:'no-store',credentials:'omit',redirect:'error'});}catch{fail('NETWORK_UNKNOWN')}
  token=null; // never persist or expose access token
  try{const data=await r.json();if(data?.protocolVersion!==1||typeof data.kind!=='string')fail('RESPONSE_UNKNOWN');return data;}catch{fail('RESPONSE_UNKNOWN')}
 }
 function controlResult(r,k){if(r.kind!==k||!dec(r.worldGeneration)||!opaque(r.playSessionId)||!whole(r.serverTimeMs)||!slotsOk(r.slots))fail('CONTROL_HELD');if(state.play&&(r.playSessionId!==state.play||r.worldGeneration!==state.generation))fail('SESSION_CHANGED');slots=clone(r.slots);return r;}
 async function doSync(){const r=await call({...base('world/sync'),afterEventSequence:0});if(r.kind!=='snapshot'||r.playSessionId!==state.play||r.worldGeneration!==state.generation||!slotsOk(r.slots)||!whole(r.eventSequence)||!whole(r.storageRevision)||!whole(r.snapshot?.tick)||r.snapshot?.worldId!==worldId||r.snapshot?.storageRevision!==r.storageRevision||!r.snapshot?.modules?.core||!r.snapshot?.modules?.agriculture)fail('SYNC_HELD');slots=clone(r.slots);snapshot=clone(r);return clone(r);}
 async function recoverControl(){
  const req=state.controlPending;if(!req)return {kind:'none'};
  if(!['character/claim','character/release'].includes(req.op)||req.playSessionId!==state.play||req.worldGeneration!==state.generation||!opaque(req.requestId)||![0,1].includes(req.slot))fail('CONTROL_CORRUPT');
  const raw=await call(req),kind=req.op==='character/claim'?'claimed':'released';
  if(raw.kind==='conflict'&&raw.protocolVersion===1&&raw.worldGeneration===state.generation&&['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE','REQUEST_ID_REUSE','STALE_WORLD_GENERATION'].includes(raw.code)){
   if(raw.playSessionId===state.play&&slotsOk(raw.slots))slots=clone(raw.slots);
   save({...state,controlPending:null});return {kind:'held',result:raw};
  }
  const r=controlResult(raw,kind);
  if(kind==='claimed'){if(r.slot!==req.slot||!dec(r.leaseEpoch)||!whole(r.expiresAtServerMs)||!r.slots[req.slot]?.ownedByThisSession)fail('CLAIM_HELD');save({...state,lease:{slot:req.slot,epoch:r.leaseEpoch},controlPending:null});}
  else{if(r.slots[req.slot]?.ownedByThisSession)fail('RELEASE_HELD');save({...state,lease:null,controlPending:null});}
  return doSync();
 }
 async function doRecovery(){
  if(!state.pending)return {kind:'none'};const env=clone(state.pending);const r=await call(env);
  if(!validateSharedCommandResult(r,env)||!['committed','duplicate'].includes(r.kind))return {kind:'held',result:r};
  // Persist sequence and clear pending atomically before telling UI it resolved.
  save({...state,sequence:env.clientSequence,pending:null});await doSync();return {kind:'resolved',receipt:clone(r.receipt)};
 }
 return Object.freeze({
  open:()=>withLock(async()=>{const r=controlResult(await call({op:'session/open',protocolVersion:1,worldId,requestId:state.openId}),'opened');if(!state.play)save({...state,play:r.playSessionId,generation:r.worldGeneration});active=true;return characterSelectorModel({slots,pendingReceipt:!!(state.pending||state.controlPending)});}),
  available:()=>withLock(async()=>{if(!active)fail('NOT_OPEN');controlResult(await call(base('character/available')),'available');return characterSelectorModel({slots,pendingReceipt:!!(state.pending||state.controlPending)});}),
  claim:slot=>withLock(async()=>{if(!active||state.pending||state.controlPending||state.lease||!slots[slot]?.available)fail('CLAIM_HELD');const req=buildClaimRequest({...base('character/claim'),slot,requestId:freshId()});save({...state,controlPending:req});return recoverControl();}),
  release:()=>withLock(async()=>{if(!active||state.pending||state.controlPending||!state.lease)fail('RELEASE_HELD');const {slot,epoch}=state.lease;save({...state,controlPending:{...base('character/release'),slot,leaseEpoch:epoch,requestId:freshId()}});return recoverControl();}),
  recoverControl:()=>withLock(async()=>{if(!active)fail('NOT_OPEN');return recoverControl();}),
  resume:()=>withLock(async()=>{if(!active||!state.lease)fail('RESUME_HELD');const {slot,epoch}=state.lease;const r=controlResult(await call({...base('character/resume'),slot,leaseEpoch:epoch}),'resumed');if(r.slot!==slot||r.leaseEpoch!==epoch)fail('FENCE_CHANGED');return doSync();}),
  heartbeat:()=>withLock(async()=>{if(!active||!state.lease)fail('LEASE_HELD');const {slot,epoch}=state.lease;const r=controlResult(await call({...base('character/heartbeat'),slot,leaseEpoch:epoch}),'renewed');if(r.slot!==slot||r.leaseEpoch!==epoch)fail('FENCE_CHANGED');return {expiresAtServerMs:r.expiresAtServerMs};}),
  sync:()=>withLock(async()=>{if(!active)fail('NOT_OPEN');return doSync();}),
  command:({type,payload,expectedCommandRevision})=>withLock(async()=>{if(!active||!state.lease||state.pending||state.controlPending||!slots[state.lease.slot]?.ownedByThisSession||!whole(state.sequence+1))fail('ACTION_HELD');const command=buildCommand({id:freshId(),worldId,actorId:['ren','calla'][state.lease.slot],type,payload,expectedCommandRevision});const envelope=buildWorldCommand({...base('world/command'),leaseEpoch:state.lease.epoch,clientSequence:state.sequence+1,command});save({...state,pending:envelope});return doRecovery();}),
  recover:()=>withLock(async()=>{if(!active)fail('NOT_OPEN');return doRecovery();}),
  status:()=>({active,stopped,pending:!!(state.pending||state.controlPending),lease:state.lease?{...state.lease}:null,snapshot:snapshot?clone(snapshot):null})
 });
}
