import {TransactionalWorldStore} from './src/cloud/transactional-adapter.mjs';
const $=id=>document.getElementById(id),out=$('out'),scope='synthetic-p0:fixture',worldId='agriculture',count=600,period=50;
const params=new URLSearchParams(location.search),clone=structuredClone, sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const stable=v=>JSON.stringify(v),eq=(x,y)=>stable(x)===stable(y);
const assert=(condition,why)=>{if(!condition)throw Error(why)};
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const dbName=id=>'miniverse-native-p0-only-'+id;
const open=(id,extra={})=>TransactionalWorldStore.open({accountScope:scope,worldId,name:dbName(id),...extra});
const storageKey=id=>'miniverse-p0-synthetic-resume:'+id;
const output=r=>{out.textContent=JSON.stringify(r,null,2);document.title='MiniVerse P0 '+(r.status||'RUNNING')};
const advance=s=>{const n=clone(s);n.tick++;for(const p of Object.values(n.modules.agriculture.data.plots))if(p.cropId&&p.watered)p.growthTicks=Math.min(240,p.growthTicks+1);return n};
const stats=a=>{const b=[...a].sort((x,y)=>x-y);return{count:b.length,meanMs:+(b.reduce((x,y)=>x+y,0)/b.length).toFixed(3),p50Ms:+b[Math.ceil(b.length*.5)-1].toFixed(3),p95Ms:+b[Math.ceil(b.length*.95)-1].toFixed(3),p99Ms:+b[Math.ceil(b.length*.99)-1].toFixed(3),maxMs:+b.at(-1).toFixed(3),over50ms:b.filter(x=>x>50).length}};
const serializedBytes=x=>new TextEncoder().encode(JSON.stringify(x)).length;
async function queueMeasure(store){
 return store.transaction(['pending','worlds','receipts'],'readonly',async get=>{
  const rows=await req(get('pending').getAll()),keys=await req(get('pending').getAllKeys());
  const worlds=await req(get('worlds').getAll()),receipts=await req(get('receipts').getAll());
  return{rows:rows.length,ops:rows.filter(x=>x.kind!=='tick-marker').length,markers:rows.filter(x=>x.kind==='tick-marker').length,
   serializedQueueBytes:rows.reduce((sum,v,i)=>sum+serializedBytes([keys[i],v]),0),serializedWorldBytes:serializedBytes(worlds),receiptRows:receipts.length};
 });
}
async function clean(id){return new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(dbName(id));r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Synthetic DB cleanup blocked; no deletion of other DBs'));})}
async function estimate(){try{return await navigator.storage.estimate()}catch{return null}}
if(params.has('contender')){
 const id=params.get('contender');$('run').hidden=true;
 const channel=new BroadcastChannel('miniverse-p0-'+id);
 channel.onmessage=async({data})=>{
  if(data?.type!=='probe')return;try{
   const contender=await open(id);const result={type:'contender',mode:contender.mode,reason:contender.readOnlyReason,visible:document.visibilityState};
   try{await contender.commitTick({operationId:'contender-no-write',expectedLocalRevision:0,snapshot:{}});result.refused=false}catch(e){result.refused=e.code==='READ_ONLY'}
   await contender.close();channel.postMessage(result);channel.close();window.close();
  }catch(e){channel.postMessage({type:'contender',error:String(e.message)});}
 };
 channel.postMessage({type:'ready'});out.textContent='Synthetic contender waiting for writer probe.';
}else if(params.has('resume')){
 $('run').hidden=true;
 const id=params.get('resume');let store;
 try{
  const data=JSON.parse(sessionStorage.getItem(storageKey(id)));assert(data,'missing synthetic reload handoff');
  store=await open(id);assert(store.mode==='readwrite','writer lock not reacquired after reload');
  const actual=await store.current();assert(eq(actual,data.expected),'durable reload world mismatch');
  const duplicate=await store.commitTick(data.lastInput);assert(duplicate.duplicate&&eq(duplicate.receipt,data.lastReceipt),'ambiguous receipt not restored');
  assert(eq(duplicate.current,actual),'duplicate changed world');
  const p=await store.pending({afterLocalRevision:actual.localRevision-1,limit:2});assert(p.length===1&&p[0].operationId===data.lastInput.operationId,'duplicate pending op after reload');
  assert(eq(await store.receipt('purchase1'),data.commandReceipt),'command receipt not preserved on reload');
  data.report.checks.reload='PASS actual navigation/reload, same tick receipt exactly once, command receipt preserved';
  data.report.status='PASS_WITH_LIMITS';data.report.limitations=['Native quota exhaustion itself not injected; native explicit abort/constraint verified only.','Origin serialized queue byte counts exclude IndexedDB engine overhead; storage estimate approximate.','One browser/device and 30s synthetic run, not handset or production QA.'];
  await store.close();store=null;await clean(id);sessionStorage.removeItem(storageKey(id));data.report.cleanup='Unique synthetic database deleted; no other database touched';output(data.report);
 }catch(e){if(store)await store.close();output({status:'FAIL',phase:'reload',error:String(e.message)});}
}else $('run').onclick=async()=>{
 $('run').disabled=true;const id=crypto.randomUUID().replaceAll('-',''),report={status:'RUNNING',runId:id,sourceCommit:'0ad4578fa97a051509e147bf87b05bd5d479572e',userAgent:navigator.userAgent,secureContext:isSecureContext,checks:{}};
 let store,channel,popup;try{
  assert(isSecureContext&&indexedDB&&navigator.locks&&crypto.subtle,'Native IDB/Web Locks/secure context unavailable');
  channel=new BroadcastChannel('miniverse-p0-'+id);
  let crossResult=null;channel.onmessage=ev=>{if(ev.data?.type==='contender')crossResult=ev.data;};
  popup=window.open('?contender='+id,'native-p0-contender-'+id);
  store=await open(id);assert(store.mode==='readwrite','initial native Web Lock not granted');
  let contender=await open(id);assert(contender.mode==='readonly'&&contender.readOnlyReason==='WRITER_BUSY','second same-tab lock not refused');
  let refused=false;try{await contender.commitTick({operationId:'no-write',expectedLocalRevision:0,snapshot:{}})}catch(e){refused=e.code==='READ_ONLY'}
  assert(refused,'native contender write not refused');await contender.close();
  report.checks.sameTabLock='PASS native Web Lock same-world contender read-only';
  if(popup){for(let i=0;i<20&&!crossResult;i++){channel.postMessage({type:'probe'});await sleep(150);}
   assert(crossResult?.mode==='readonly'&&crossResult.refused===true,'cross-tab contender failed or timed out');report.checks.crossTabLock='PASS separate native tab refused write';
  }else report.checks.crossTabLock='BLOCKED popup disallowed; native same-tab contention verified';
  channel.close();try{popup?.close()}catch{}output(report);
  const raw=await (await fetch('./fixtures/legacy-populated-v1.json',{cache:'no-store'})).text();
  const migrated=await store.migrateLegacy({raw,sourceKey:'synthetic-only-v1',sourceStorageRevision:17});
  let cur=migrated.current;assert((await store.legacyBackup(migrated.hash)).raw===raw,'raw legacy backup mismatch');
  const c={id:'purchase1',worldId,actorId:'fixture',type:'agriculture/buy-seeds',payload:{quantity:5},expectedCommandRevision:0};
  const next=clone(cur.snapshot);next.modules.agriculture.data.inventory.wheat_seed+=5;next.modules.agriculture.data.economy.coins-=15;next.commandRevision++;
  const commandInput={command:c,receipt:{commandId:c.id,status:'accepted',appliedTick:next.tick,commandRevision:1},snapshot:next,expectedLocalRevision:cur.localRevision};
  cur=(await store.commitCommand(commandInput)).current;
  const commandReceipt=await store.receipt('purchase1');assert((await store.commitCommand({command:c})).duplicate,'command receipt not idempotent');
  const beforeAbort=clone(cur);try{await store.transaction(['worlds'],'readwrite',async get=>{const altered=clone(cur);altered.snapshot.modules.agriculture.data.economy.coins=99999;await req(get('worlds').put(altered,[scope,worldId]));throw Error('intentional synthetic transaction abort');});throw Error('explicit abort unexpectedly succeeded')}catch(e){assert(e.message==='intentional synthetic transaction abort','unexpected abort result: '+e.message)}
  assert(eq(await store.current(),beforeAbort),'native explicit abort failed rollback');
  try{await store.transaction(['worlds','pending'],'readwrite',async get=>{const altered=clone(cur);altered.snapshot.modules.agriculture.data.economy.coins=99998;await req(get('worlds').put(altered,[scope,worldId]));await req(get('pending').add({invalid:true},[scope,worldId,0,'migration:'+migrated.hash]));});throw Error('constraint unexpectedly committed')}catch(e){assert(e.name==='ConstraintError','unexpected constraint result: '+e.message);}
  assert(eq(await store.current(),beforeAbort),'native constraint rollback failed');
  report.checks.atomicRollback='PASS native IDB explicit abort and duplicate-key constraint roll back earlier world write';
  report.checks.migration='PASS native v1 raw backup and durable command receipt';
  report.before=await queueMeasure(store);report.originEstimateBefore=await estimate();
  const durations=[],lateness=[];let hidden=0,lastInput,lastReceipt;
  const start=performance.now();
  for(let i=0;i<count;i++){
   const due=start+i*period;await sleep(due-performance.now());const t=performance.now();lateness.push(t-due);if(document.hidden)hidden++;
   lastInput={operationId:'benchmark_'+i,expectedLocalRevision:cur.localRevision,snapshot:advance(cur.snapshot)};
   const result=await store.commitTick(lastInput);durations.push(performance.now()-t);cur=result.current;lastReceipt=result.receipt;
   if(i%100===99){report.progress=i+1;output(report);}
  }
  const elapsed=performance.now()-start;report.ticks={...stats(durations),schedule:stats(lateness),elapsedMs:+elapsed.toFixed(3),effectiveHz:+(count/elapsed*1000).toFixed(3),hiddenIterations:hidden};
  report.after=await queueMeasure(store);report.originEstimateAfter=await estimate();
  report.queueGrowth={serializedBytesAdded:report.after.serializedQueueBytes-report.before.serializedQueueBytes,tickOps:report.after.ops-report.before.ops,tickMarkers:report.after.markers-report.before.markers,bytesPerTick:+((report.after.serializedQueueBytes-report.before.serializedQueueBytes)/count).toFixed(1)};
  assert(report.queueGrowth.tickOps===count&&report.queueGrowth.tickMarkers===count,'pending growth count mismatch');assert(cur.snapshot.tick===next.tick+count&&cur.receiptCount===1,'tick/receipt count mismatch');
  let page=[],after=-1;for(let i=0;i<20;i++){let p=await store.pending({afterLocalRevision:after,limit:100});if(!p.length)break;assert(p.length<=100&&p.every(v=>v.kind!=='tick-marker'),'pending page invalid');page.push(...p);after=p.at(-1).localRevision;}assert(page.length===count+2&&new Set(page.map(v=>v.localRevision)).size===page.length,'bounded queue omitted or repeated op');
  report.checks.boundedQueue='PASS '+page.length+' chronological operations across 100-entry pages; tick-ID markers excluded';
  report.checks.timing=hidden?'INVALIDATED by hidden/background iterations':'MEASURED foreground native synthetic run, not production performance qualification';
  sessionStorage.setItem(storageKey(id),JSON.stringify({report,expected:cur,lastInput,lastReceipt,commandReceipt}));await store.close();store=null;
  location.search='?resume='+id;
 }catch(e){if(store)await store.close();try{popup?.close()}catch{}try{channel?.close()}catch{}report.status='FAIL';report.error=String(e.message);output(report);}
};
