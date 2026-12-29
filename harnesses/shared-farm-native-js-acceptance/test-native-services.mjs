// Authorized disposable PostgreSQL only; test constructor uses actual pinned services but not production qualification.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {buildTrustedControl} from './src/control-service-internal.mjs';
import {buildTrustedService} from './src/command-service-internal.mjs';
import {buildSyncService} from './src/sync-service-internal.mjs';
import {checkKernelReadiness} from './src/portable-kernel.mjs';
import {createTrustedControlService} from './src/control-service.mjs';
import {createTrustedCommandService} from './src/command-service.mjs';
import {createTrustedSyncService} from './src/sync-service.mjs';
const require=createRequire(import.meta.url),{Pool}=require('pg');
// No configurable host, DSN or remote target. Fresh parent runner private socket and marker only.
const marker=process.env.MV_NATIVE_FIXTURE;
assert.ok(marker&&/^\/tmp\/mv-sf1-native-js-[^/]+\/native-fixture\.json$/.test(marker),'missing disposable marker');
assert.equal(fs.statSync(marker).uid,process.getuid());assert.equal(fs.statSync(marker).mode&0o777,0o600);
const cfg=JSON.parse(fs.readFileSync(marker,'utf8'));assert.match(cfg.nonce,/^[a-f0-9]{64}$/);assert.equal(cfg.pid,process.ppid);assert.equal(cfg.socket,path.join(path.dirname(marker),'s'));assert.equal(cfg.port,55417);assert.equal(fs.statSync(cfg.socket).mode&0o777,0o700);
assert.ok(fs.statSync(path.join(cfg.socket,'.s.PGSQL.55417')).isSocket());
const realPool=new Pool({host:cfg.socket,port:cfg.port,user:'fixture_runtime',database:'postgres',max:16,connectionTimeoutMillis:5000,idleTimeoutMillis:1000,application_name:'sf1-native-js-acceptance'});
const owner='00000000-0000-4000-8000-000000000001',world='agriculture',g='1';
const auth=new Map(),proofs=new Map();for(let i=0;i<10;i++){const token='synthetic-'+i;auth.set(token,`00000000-0000-4000-8000-0000000000${String(i+10).padStart(2,'0')}`);proofs.set(token,Buffer.alloc(32,i+1).toString('base64url'));}
const verifyBearer=async token=>{if(!auth.has(token))throw Object.assign(Error('synthetic'),{code:'UNAUTHORIZED'});return Object.freeze({verified:true,userId:owner,authSessionId:auth.get(token),expiresAtMs:Date.now()+600000});};
let connected=0;const pool={async connect(){connected++;return realPool.connect();}};
const opts={pool,verifyBearer,ownerId:owner},snap=JSON.parse(fs.readFileSync(new URL('./expected-core2.json',import.meta.url)));
function nativeTestOnly(){assert.ok(cfg.socket.startsWith('/tmp/mv-sf1-native-js-'));return {control:buildTrustedControl({...opts,qualification:()=>true}),command:buildTrustedService({...opts,qualification:()=>true}),sync:buildSyncService({...opts,qualified:()=>true})};}
const svc=nativeTestOnly(),token=i=>'synthetic-'+i,results=[];let groups=0;const pass=x=>{groups++;console.log('PASS',x);};
const kind=(r,k,c)=>{assert.equal(r.kind,k);if(c)assert.equal(r.code,c);return r;};
const send=async(lane,request,t,proof=proofs.get(t))=>{const r=await svc[lane].handle({bearer:t,proof,request});results.push({lane,result:r});return r;};
const until=async(lane,request,t)=>{for(let i=0;i<12;i++){const r=await send(lane,request,t);if(r.kind!=='retryable')return r;await new Promise(r=>setTimeout(r,15));}throw Error('EXCESSIVE_RETRIES');};
const open=i=>({op:'session/open',protocolVersion:1,worldId:world,requestId:'open'+i});
const ctl=(op,p,extra={})=>({op:'character/'+op,protocolVersion:1,playSessionId:p,worldGeneration:g,...extra});
const claim=(p,slot,id)=>ctl('claim',p,{slot,requestId:id});
const cmd=(p,actorId,epoch,id,seq,x,z=7375)=>({op:'world/command',protocolVersion:1,playSessionId:p,worldGeneration:g,leaseEpoch:epoch,clientSequence:seq,command:{id,worldId:world,actorId,type:'core/move',payload:{x,z}}});
const sync=(p,afterEventSequence=0)=>({op:'world/sync',protocolVersion:1,playSessionId:p,worldGeneration:g,afterEventSequence});
const receipt=(p,id)=>({op:'world/receipt',protocolVersion:1,playSessionId:p,worldGeneration:g,commandId:id});
try{
 const identity=(await realPool.query("SELECT current_user, current_setting('server_version_num') AS version, current_setting('listen_addresses') AS listen, current_database() AS db, rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];assert.equal(identity.current_user,'fixture_runtime');assert.equal(identity.db,'postgres');assert.equal(identity.listen,'');assert.equal(Math.floor(Number(identity.version)/10000),17);assert.equal(identity.rolsuper,false);assert.equal(identity.rolbypassrls,false);pass('real private PG17, non-superuser runtime, no BYPASSRLS, TCP disabled');
 assert.equal(checkKernelReadiness(snap).qualified,false);const held=[createTrustedControlService({...opts,qualifiedProbeSnapshot:snap}),createTrustedCommandService({...opts,qualifiedProbeSnapshot:snap}),createTrustedSyncService({...opts,qualifiedProbeSnapshot:snap})];kind(await held[0].handle({bearer:token(0),proof:proofs.get(token(0)),request:open(0)}),'fatal','WORLD_HELD');const dummy='00000000-0000-4000-8000-000000000099';kind(await held[1].handle({bearer:token(0),proof:proofs.get(token(0)),request:cmd(dummy,'ren','1','held',1,100)}),'fatal','WORLD_HELD');kind(await held[2].handle({bearer:token(0),proof:proofs.get(token(0)),request:sync(dummy)}),'fatal','WORLD_HELD');assert.equal(connected,0);pass('real-pool production facades still hold pre-connection');
 const opens=[];for(let i=0;i<10;i++)opens.push(kind(await until('control',open(i),token(i)),'opened'));assert.equal(new Set(opens.map(r=>r.playSessionId)).size,10);assert.deepEqual(await until('control',open(0),token(0)),opens[0]);kind(await send('control',open(0),token(0),proofs.get(token(1))),'fatal','UNAUTHORIZED');pass('native open, session proof binding, exact receipt replay');
 // 8 actual independently concurrent requests through real pool. Native 100-waiter SQL fixture separate.
 const attempts=await Promise.all(opens.slice(0,8).map((o,i)=>until('control',claim(o.playSessionId,0,'race'+i),token(i))));assert.equal(attempts.filter(r=>r.kind==='claimed').length,1);assert.equal(attempts.filter(r=>r.kind==='conflict'&&r.code==='CHARACTER_BUSY').length,7);const ai=attempts.findIndex(r=>r.kind==='claimed'),bi=ai===0?1:0,A=opens[ai].playSessionId,B=opens[bi].playSessionId,ca=attempts[ai];kind(await until('control',claim(A,1,'double'),token(ai)),'conflict','SESSION_ALREADY_CLAIMED');const cb=kind(await until('control',claim(B,1,'second'),token(bi)),'claimed');pass('8 interleaved actual native service claims, one winner, seven busy; distinct slot success');
 const m1=cmd(A,'ren',ca.leaseEpoch,'moveA',1,2400),m2=cmd(B,'calla',cb.leaseEpoch,'moveB',1,4505,8100);const r1=kind(await until('command',m1,token(ai)),'committed'),r2=kind(await until('command',m2,token(bi)),'committed');assert.equal(r1.receipt.status,'accepted');assert.equal(r2.receipt.status,'accepted');assert.deepEqual(await until('command',m1,token(ai)),{...r1,kind:'duplicate'});assert.deepEqual(await until('command',receipt(A,'moveA'),token(ai)),{...r1,kind:'duplicate'});kind(await send('command',receipt(B,'moveA'),token(bi)),'fatal','UNAUTHORIZED');kind(await send('sync',sync(A),token(ai),proofs.get(token(bi))),'fatal','UNAUTHORIZED');pass('actual native command, exact retry and cross-proof/auth receipt/sync denial');
 const tail=kind(await until('sync',sync(A,1),token(ai)),'events');assert.deepEqual(tail.events.map(e=>e.receipt),[r2.receipt]);const before=kind(await until('sync',sync(B),token(bi)),'snapshot');assert.equal(before.eventSequence,2);pass('native sync ordered exact event and snapshot');
 const fault=cmd(A,'ren',ca.leaseEpoch,'rollback',2,9999);kind(await until('command',fault,token(ai)),'fatal','WORLD_HELD');kind(await send('command',receipt(A,'rollback'),token(ai)),'fatal','UNAUTHORIZED');const recovery=kind(await until('sync',sync(A),token(ai)),'snapshot');assert.equal(recovery.eventSequence,2);assert.equal(recovery.snapshot.commandRevision,before.snapshot.commandRevision);const replacement=kind(await until('command',cmd(A,'ren',ca.leaseEpoch,'afterRollback',2,2500),token(ai)),'committed');assert.equal(replacement.eventSequence,3);pass('native SQL conditional trigger aborts state CAS; event/session sequence rolled back and valid same sequence succeeds');
 const resume=kind(await until('control',ctl('resume',A,{slot:0,leaseEpoch:ca.leaseEpoch}),token(ai)),'resumed');assert.equal(resume.expiresAtServerMs,ca.expiresAtServerMs);const release=ctl('release',A,{slot:0,leaseEpoch:ca.leaseEpoch,requestId:'releaseA'});const rel=kind(await until('control',release,token(ai)),'released');assert.deepEqual(await until('control',release,token(ai)),rel);kind(await send('command',cmd(A,'ren',ca.leaseEpoch,'stale',3,3000),token(ai)),'conflict','STALE_LEASE');const view=kind(await until('sync',sync(B),token(bi)),'snapshot');assert.deepEqual(view.slots.map(s=>s.available),[true,false]);pass('native resume nonrenewing, exact release replay and stale fence');
 // Ensure actual pooled runtime no owner GUC leaks after commit/rollback and no raw legacy backup read grant.
 const check=(await realPool.query("SELECT nullif(current_setting('mv_sf1.owner_id',true),'') IS NULL AS cleared,(SELECT count(*) FROM mv_sf1.world_gate) AS hidden")).rows[0];assert.equal(check.cleared,true);assert.equal(check.hidden,'0');await assert.rejects(()=>realPool.query('SELECT * FROM mv_sf1.migration_backup'),e=>e.code==='42501');pass('native runtime RLS unset owner fails closed, raw backup access denied');
 assert.ok(results.every(x=>![...proofs.values()].some(p=>JSON.stringify(x).includes(p))));console.log(`NATIVE_JS_SERVICE_FIXTURE_PASS ${groups}/${groups} groups; synthetic verified identities only, no real JWT/Edge/deployment or physical devices.`);
}finally{await realPool.end();}
