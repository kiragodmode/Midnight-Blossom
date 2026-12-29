import assert from 'node:assert/strict';import {webcrypto} from 'node:crypto';import {createStageClient} from './stage-client.mjs';
const s=new Map(),storage={getItem:k=>s.get(k)??null,setItem:(k,v)=>s.set(k,v)};
const slotview=(own=false)=>[{slot:0,characterId:'ren',available:!own,ownedByThisSession:own},{slot:1,characterId:'calla',available:true,ownedByThisSession:false}];
let own=false,seen=[],lostClaim=true,lostCommand=true;const envs=[];
const http=async(_endpoint,opt)=>{const q=JSON.parse(opt.body);assert.equal(opt.headers.Authorization,'Bearer fixture');assert.match(opt.headers['X-MiniVerse-Play-Proof'],/^[A-Za-z0-9_-]{43}$/);seen.push(q);let b={protocolVersion:1,playSessionId:'play1',worldGeneration:'1',serverTimeMs:1000,slots:slotview(own)};
if(q.op==='session/open')b.kind='opened';
else if(q.op==='character/claim'){own=true;b={...b,kind:'claimed',slot:0,leaseEpoch:'1',expiresAtServerMs:31000,slots:slotview(true)};if(lostClaim){lostClaim=false;throw Error('lost');}}
else if(q.op==='world/command'){envs.push(q);b={kind:'committed',protocolVersion:1,worldGeneration:'1',eventSequence:1,storageRevision:1,receipt:{commandId:q.command.id,status:'accepted',appliedTick:0,commandRevision:1}};if(lostCommand){lostCommand=false;throw Error('lost');}b.kind='duplicate';}
else if(q.op==='world/sync')b={...b,kind:'snapshot',eventSequence:1,storageRevision:1,snapshot:{worldId:'miniverse-stage',tick:0,storageRevision:1,modules:{core:{},agriculture:{}}}};
else if(q.op==='character/release'){own=false;b={...b,kind:'released',slots:slotview(false)};}else throw Error(q.op);
return new Response(JSON.stringify(b));};
const opts={endpoint:'https://fixture.invalid/stage',ownerId:'owner',authSessionId:'auth1',storage,getAccessToken:async()=> 'fixture',cryptoImpl:webcrypto,fetchImpl:http};
let c=createStageClient(opts);assert.equal((await c.open()).options.length,2);await assert.rejects(c.claim(0),/NETWORK_UNKNOWN/);assert.equal(c.status().pending,true);
let old=seen.at(-1);c=createStageClient(opts);await c.open();await c.recoverControl();assert.deepEqual(seen.filter(x=>x.op==='character/claim').at(-1),old);assert.equal(c.status().lease.epoch,'1');
await assert.rejects(c.command({type:'core/move',payload:{x:1,z:2}}),/NETWORK_UNKNOWN/);assert.equal(c.status().pending,true);await assert.rejects(c.command({type:'core/move',payload:{x:2,z:3}}),/ACTION_HELD/);c=createStageClient(opts);await c.open();assert.equal((await c.recover()).receipt.status,'accepted');assert.deepEqual(envs[0],envs[1]);assert.equal(c.status().pending,false);await c.release();assert.equal(c.status().lease,null);assert(![...s.values()].some(v=>v.includes('Bearer fixture')||v.includes('"token"')));
console.log('PASS lost claim/command exact persistence/reload, blocks second command, release, no token stored');
