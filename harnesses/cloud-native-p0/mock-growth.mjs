// Mock-only bounded queue growth and pacing fixture. Not native IDB performance.
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
import {TransactionalWorldStore} from './src/cloud/transactional-adapter.mjs';
import {MockIDB,MockLocks,MockKeyRange} from './fixtures/mock-idb.mjs';
globalThis.IDBKeyRange=MockKeyRange;
const factory=new MockIDB(),locks=new MockLocks(),name='synthetic-growth-only',scope='synthetic-p0:fixture',worldId='agriculture',count=600,period=50;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms))),bytes=x=>Buffer.byteLength(JSON.stringify(x));
const stats=a=>{const b=[...a].sort((x,y)=>x-y);return{count:b.length,meanMs:+(b.reduce((x,y)=>x+y,0)/b.length).toFixed(3),p50Ms:+b[Math.ceil(b.length*.5)-1].toFixed(3),p95Ms:+b[Math.ceil(b.length*.95)-1].toFixed(3),p99Ms:+b[Math.ceil(b.length*.99)-1].toFixed(3),maxMs:+b.at(-1).toFixed(3),over50ms:b.filter(x=>x>50).length}};
const store=await TransactionalWorldStore.open({accountScope:scope,worldId,indexedDB:factory,locks,crypto:webcrypto,name});
const backend=factory.backend(name),measure=()=>{
 const rows=[...backend.maps.get('pending').values()];return{rows:rows.length,ops:rows.filter(x=>x.v.kind!=='tick-marker').length,markers:rows.filter(x=>x.v.kind==='tick-marker').length,
  serializedQueueBytes:rows.reduce((sum,x)=>sum+bytes([x.k,x.v]),0),
  serializedTickOperations:rows.filter(x=>x.v.kind==='tick').reduce((sum,x)=>sum+bytes([x.k,x.v]),0),
  serializedTickMarkers:rows.filter(x=>x.v.kind==='tick-marker').reduce((sum,x)=>sum+bytes([x.k,x.v]),0),
  worldRows:backend.maps.get('worlds').size,receiptRows:backend.maps.get('receipts').size};
};
const raw=fs.readFileSync(new URL('./fixtures/legacy-populated-v1.json',import.meta.url),'utf8');
let cur=(await store.migrateLegacy({raw,sourceKey:'synthetic-only-v1',sourceStorageRevision:17})).current;
const c={id:'purchase1',worldId,actorId:'fixture',type:'agriculture/buy-seeds',payload:{quantity:5},expectedCommandRevision:0},next=structuredClone(cur.snapshot);
next.modules.agriculture.data.inventory.wheat_seed+=5;next.modules.agriculture.data.economy.coins-=15;next.commandRevision++;
cur=(await store.commitCommand({command:c,receipt:{commandId:c.id,status:'accepted',appliedTick:next.tick,commandRevision:1},snapshot:next,expectedLocalRevision:cur.localRevision})).current;
const before=measure(),durations=[],lateness=[],start=performance.now();
for(let i=0;i<count;i++){
 const due=start+i*period;await sleep(due-performance.now());const t=performance.now();lateness.push(t-due);
 const snapshot=structuredClone(cur.snapshot);snapshot.tick++;
 for(const p of Object.values(snapshot.modules.agriculture.data.plots))if(p.cropId&&p.watered)p.growthTicks=Math.min(240,p.growthTicks+1);
 cur=(await store.commitTick({operationId:'benchmark_'+i,expectedLocalRevision:cur.localRevision,snapshot})).current;
 durations.push(performance.now()-t);
}
const elapsed=performance.now()-start,after=measure();
const growth=after.serializedQueueBytes-before.serializedQueueBytes,perTick=growth/count;
let page=[],cursor=-1;for(let i=0;i<20;i++){const p=await store.pending({afterLocalRevision:cursor,limit:100});if(!p.length)break;page.push(...p);cursor=p.at(-1).localRevision}
if(after.ops-before.ops!==count||after.markers-before.markers!==count||page.length!==count+2||cur.receiptCount!==1||cur.snapshot.tick!==next.tick+count)throw Error('queue fixture verification failed');
await store.close();
console.log(JSON.stringify({
 sourceCommit:'0ad4578fa97a051509e147bf87b05bd5d479572e',evidence:'MOCK_ONLY; NOT native browser, no real IDB or disk IO; mock clones stores per transaction',node:process.version,
 targetHz:20,sampleTicks:count,elapsedMs:+elapsed.toFixed(3),mockEffectiveHz:+(count/elapsed*1000).toFixed(3),mockCommitTiming:stats(durations),mockScheduledLateness:stats(lateness),
 before,after,serializedGrowthBytes:growth,bytesPerTick:+perTick.toFixed(1),serializedEstimatePerMinute:+(perTick*1200).toFixed(0),serializedEstimatePerHour:+(perTick*72000).toFixed(0),
 verified:{exactTickOps:count,exactTickMarkers:count,boundedPendingPages:page.length,receiptCount:cur.receiptCount,finalTick:cur.snapshot.tick,localRevision:cur.localRevision},
 limits:['UTF-8 JSON key+value bytes in synthetic pending store, not IDB on-disk bytes or browser storage quota','No marker compaction/dequeue; linear growth extrapolated; longer IDs, revisions and real storage overhead may increase growth','Mock pacing and timings unrepresentative of native browser/Android']
},null,2));
