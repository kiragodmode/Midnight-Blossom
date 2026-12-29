import assert from 'node:assert/strict';import fs from 'node:fs';import * as ui from '../src/interface/interface.js';import * as vis from '../src/visuals/visuals.mjs';
const env=ui.buildWorldCommand({playSessionId:'session1',worldGeneration:'1',leaseEpoch:'1',clientSequence:1,command:ui.buildCommand({id:'test1',worldId:'agriculture',actorId:'ren',type:'core/move',payload:{x:1000,z:1000}})});
const receipt={commandId:'test1',status:'accepted',appliedTick:247,commandRevision:1};
const good={kind:'committed',protocolVersion:1,worldGeneration:'1',receipt,eventSequence:1,storageRevision:2};
const e=(kind,code)=>({kind,protocolVersion:1,worldGeneration:'1',code});
const cases=[
 ['accepted',good,'accepted'],['exact duplicate',{...good,kind:'duplicate'},'accepted'],
 ['committed rejection',{...good,receipt:{...receipt,status:'rejected',errorCode:'CONFLICT'}},'rejected'],
 ['legacy bare',receipt,'unknown'],['protocol absent',{...good,protocolVersion:undefined},'unknown'],
 ['wrong generation',{...good,worldGeneration:'2'},'unknown'],['foreign id',{...good,receipt:{...receipt,commandId:'other'}},'unknown'],
 ['missing event',{...good,eventSequence:undefined},'unknown'],['negative storage',{...good,storageRevision:-1},'unknown'],
 ['extra metadata',{...good,fingerprint:'test'},'unknown'],['missing applied tick',{...good,receipt:{...receipt,appliedTick:undefined}},'unknown'],
 ['rejected no code',{...good,receipt:{...receipt,status:'rejected'}},'unknown'],
 ['accepted with code',{...good,receipt:{...receipt,errorCode:'CONFLICT'}},'unknown'],
 ['valid conflict',e('conflict','STALE_LEASE'),'held'],['valid fatal',e('fatal','WORLD_HELD'),'held'],['valid retryable',e('retryable','AUTHORITY_BUSY'),'retryable']
];
for(const [label,result,phase] of cases){const m=new Map();const pending=ui.createPendingRetryStore({setItem:(k,v)=>m.set(k,v),getItem:k=>m.get(k),removeItem:k=>m.delete(k)});const s=await ui.dispatchWithReceipt({dispatch:async()=>result},env,()=>{},pending);assert.equal(s.phase,phase,label);if(['accepted','rejected'].includes(phase))assert.equal(pending.load('test1'),null);else assert.deepEqual(pending.load('test1'),env);console.log('PASS',label);}
const snapshot=JSON.parse(fs.readFileSync(new URL('../harnesses/shared-farm-protocol1/fixtures/v021/expected-core2.json',import.meta.url),'utf8'));const slots=[{slot:0,characterId:'ren',available:false,ownedByThisSession:true},{slot:1,characterId:'calla',available:false,ownedByThisSession:false}];
const stale=slots.map(s=>({...s,ownedByThisSession:!s.ownedByThisSession}));
function capture(input,opts){const trace=[];const ctx=new Proxy({},{get:(t,k)=>k in t?t[k]:['createLinearGradient','createRadialGradient'].includes(k)?(...a)=>{trace.push([k,...a]);return {addColorStop:(...x)=>trace.push(['stop',...x])}}:k==='measureText'?()=>({width:0}):(...a)=>trace.push([k,...a]),set:(t,k,v)=>{t[k]=v;trace.push(['set',k,typeof v==='object'?'gradient':v]);return true}});const c={clientWidth:800,clientHeight:600,width:0,height:0,getContext:()=>ctx};const r=vis.createRenderer(c,opts);trace.length=0;r.draw(null,input,0);return trace;}
const bare=capture(snapshot,{slots}),wrapped=capture({kind:'snapshot',snapshot,slots},{slots:stale});assert.deepEqual(wrapped,bare);assert(wrapped.some(x=>x[0]==='fillText'&&String(x[1]).includes('tick '+snapshot.tick)));assert(wrapped.some(x=>x[0]==='fillText'&&String(x[1]).includes('Ren (You)')));assert(wrapped.some(x=>x[0]==='fillText'&&String(x[1]).includes('Calla (Remote)')));assert.deepEqual(capture({kind:'events',events:[]},{slots}),[]);console.log('PASS renderer full canvas trace equivalence, fresh slots override, no draw on raw events');
