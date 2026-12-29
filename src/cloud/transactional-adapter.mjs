// Local-only transactional save adapter. Never opens existing v1 storage or sends network.
import {canonical,opaque,validateWorld,validateReceipt,validateCommand,validateCommandIdentity,migrateV1} from './contract-validation.mjs';
export const DB_NAME='miniverse-v02-transactional';
const STORES=['worlds','receipts','pending','legacyBackups','migrations'];
const clone=x=>structuredClone(x);
const whole=x=>Number.isSafeInteger(x)&&x>=0;
const fail=code=>Object.assign(Error(code),{code});
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||fail('IDB_REQUEST_FAILED'));});
const completed=tx=>new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||fail('IDB_TRANSACTION_ABORTED'));tx.onerror=()=>{/* default error bubbles and aborts */};});
function openDb(factory,name){
 return new Promise((resolve,reject)=>{
  const r=factory.open(name,1);let abandoned=false;
  r.onupgradeneeded=()=>{for(const s of STORES)if(!r.result.objectStoreNames.contains(s))r.result.createObjectStore(s);};
  r.onerror=()=>{abandoned=true;reject(r.error||fail('IDB_OPEN_FAILED'));};
  r.onblocked=()=>{abandoned=true;reject(fail('IDB_UPGRADE_BLOCKED'));};
  r.onsuccess=()=>{if(abandoned){r.result.close();return;}resolve(r.result);};
 });
}
export class TransactionalWorldStore{
 // accountScope must be supplied by verified auth/core, never a raw password/email;
 // use a stable origin/project-qualified opaque account identifier.
 static async open({accountScope,worldId,indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks,crypto=globalThis.crypto,name=DB_NAME}={}){
  if(typeof accountScope!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(accountScope)||!opaque(worldId))throw fail('INVALID_SCOPE');
  if(!indexedDB||typeof indexedDB.open!=='function')throw fail('IDB_UNAVAILABLE');
  const s=new TransactionalWorldStore({accountScope,worldId,locks,crypto,name});
  s.db=await openDb(indexedDB,name);
  s.db.onversionchange=()=>{void s.close();};
  await s.acquire();
  return s;
 }
 constructor({accountScope,worldId,locks,crypto,name}){
  this.scope=accountScope;this.worldId=worldId;this.locks=locks;this.crypto=crypto;this.name=name;this.writer=false;this.closing=false;
  this.base=[accountScope,worldId];this.active=new Set();this.transactions=new Set();
  this.lockName=JSON.stringify(['miniverse-v02',accountScope,worldId]);
  this.mode='readonly';this.readOnlyReason='WEB_LOCKS_UNAVAILABLE';
 }
 async acquire(){
  if(!this.locks||typeof this.locks.request!=='function')return;
  let ready,unlock;const granted=new Promise(r=>ready=r),hold=new Promise(r=>unlock=r);this.unlock=unlock;
  try{
   this.lockJob=Promise.resolve(this.locks.request(this.lockName,{mode:'exclusive',ifAvailable:true},async lock=>{
    if(!lock||this.closing){this.readOnlyReason='WRITER_BUSY';ready(false);return;}
    this.writer=true;this.mode='readwrite';this.readOnlyReason=null;ready(true);
    await hold;
    this.writer=false;this.mode='readonly';
   })).catch(()=>{this.writer=false;this.mode='readonly';this.readOnlyReason='WEB_LOCK_FAILED';for(const tx of this.transactions)try{tx.abort();}catch{}ready(false);});
   await granted;
  }catch{this.writer=false;this.mode='readonly';this.readOnlyReason='WEB_LOCK_FAILED';ready(false);}
 }
 guard(write=false){
  if(this.closing||!this.db)throw fail('STORE_CLOSED');
  if(write&&!this.writer)throw fail('READ_ONLY');
 }
 transaction(stores,mode,body){
  this.guard(mode==='readwrite');
  const tx=this.db.transaction(stores,mode);this.transactions.add(tx);
  const done=completed(tx);done.catch(()=>{});
  const op=(async()=>{try{
    // Only IDB requests are awaited inside this callback; hashing and input validation occur before.
    const result=await body(name=>tx.objectStore(name));await done;return clone(result);
   }catch(e){try{tx.abort();}catch{}try{await done;}catch{}throw e;}
   finally{this.transactions.delete(tx);}})();
  this.active.add(op);op.finally(()=>this.active.delete(op)).catch(()=>{});
  return op;
 }
 async close(){
  if(this.closeJob)return this.closeJob;
  this.closing=true;this.writer=false;this.mode='readonly';
  this.closeJob=(async()=>{await Promise.allSettled([...this.active]);this.unlock?.();await this.lockJob;this.db?.close();this.db=null;})();
  return this.closeJob;
 }
 validateRow(row){
  if(!row||!whole(row.localRevision)||!whole(row.receiptCount)||row.scope!==this.scope||row.worldId!==this.worldId||row.snapshot?.worldId!==this.worldId)throw fail('INVALID_LOCAL_RECORD');
  validateWorld(row.snapshot);return row;
 }
 async current(){
  return this.transaction(['worlds'],'readonly',async get=>{const row=await request(get('worlds').get(this.base));return row===undefined?null:this.validateRow(row);});
 }
 async receipt(commandId){
  if(!opaque(commandId))throw fail('INVALID_COMMAND_ID');return this.transaction(['receipts'],'readonly',async get=>{const row=await request(get('receipts').get([...this.base,commandId]));if(!row)return null;validateReceipt(row.receipt);return row;});
 }
 async pending({afterLocalRevision=-1,limit=100}={}){
  if(!Number.isSafeInteger(afterLocalRevision)||afterLocalRevision< -1||afterLocalRevision>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw fail('INVALID_PENDING_PAGE');
  return this.transaction(['pending'],'readonly',async get=>{
   // A bounded world prefix range, not a cross-account getAll. Compound keys are
   // [scope,world,localRevision,id]; IDB array keys compare lexicographically.
   const range=globalThis.IDBKeyRange?.bound([...this.base,afterLocalRevision+1],[...this.base,[]]);
   if(!range)throw fail('IDB_KEY_RANGE_UNAVAILABLE');
   const rows=await request(get('pending').getAll(range,limit));
   if(rows.some(r=>r.scope!==this.scope||r.worldId!==this.worldId))throw fail('INVALID_PENDING_SCOPE');
   return rows.sort((a,b)=>a.localRevision-b.localRevision);
  });
 }
 async legacyBackup(hash){
  if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw fail('INVALID_BACKUP_HASH');
  return this.transaction(['legacyBackups'],'readonly',async get=>await request(get('legacyBackups').get([...this.base,hash]))??null);
 }
 async migrateLegacy({raw,sourceKey,sourceStorageRevision=null}={}){
  this.guard(true);
  if(typeof raw!=='string'||!raw.length||typeof sourceKey!=='string'||!sourceKey.length||sourceKey.length>512||sourceStorageRevision!==null&&!whole(sourceStorageRevision))throw fail('INVALID_LEGACY_SOURCE');
  const bytes=new TextEncoder().encode(raw);
  if(bytes.length>256*1024)throw fail('LEGACY_TOO_LARGE');
  let source;try{source=JSON.parse(raw);}catch{throw fail('INVALID_LEGACY_JSON');}
  const snapshot=migrateV1(source,this.worldId);
  if(!this.crypto?.subtle)throw fail('DIGEST_UNAVAILABLE');
  const digest=new Uint8Array(await this.crypto.subtle.digest('SHA-256',bytes));
  const hash=Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
  // Writer may have closed during hashing; guard again before starting IDB transaction.
  const markerKey=[...this.base,hash,2];
  return this.transaction(STORES,'readwrite',async get=>{
   const marker=await request(get('migrations').get(markerKey));
   const existing=await request(get('worlds').get(this.base));
   if(marker){
    const backup=await request(get('legacyBackups').get([...this.base,hash]));
    if(!backup||backup.raw!==raw||backup.hash!==hash||!existing)throw fail('INVALID_MIGRATION_MARKER');
    validateWorld(marker.migratedSnapshot);this.validateRow(existing);
    return {alreadyMigrated:true,hash,migratedSnapshot:marker.migratedSnapshot,current:existing};
   }
   if(existing!==undefined)throw fail('WORLD_EXISTS');
   const metadata={sourceKey,legacyHash:hash,sourceStorageRevision,migrationVersion:2};
   const world={scope:this.scope,worldId:this.worldId,localRevision:0,receiptCount:0,snapshot,metadata};
   await request(get('legacyBackups').add({scope:this.scope,worldId:this.worldId,raw,hash,byteLength:bytes.length,sourceKey,sourceStorageRevision},[...this.base,hash]));
   await request(get('worlds').add(world,this.base));
   await request(get('migrations').add({scope:this.scope,worldId:this.worldId,hash,migratedSnapshot:snapshot,metadata},markerKey));
   // This is a local pending migration marker, NOT authority to write live v2.
   await request(get('pending').add({scope:this.scope,worldId:this.worldId,kind:'migration',id:'migration:'+hash,localRevision:0,hash,sourceStorageRevision},[...this.base,0,'migration:'+hash]));
   return {alreadyMigrated:false,hash,migratedSnapshot:snapshot,current:world};
  });
 }
 async commitCommand({command,receipt,snapshot,expectedLocalRevision}={}){
  this.guard(true);
  // A canonical valid identity is necessary to persist even an INVALID_PAYLOAD rejection.
  validateCommandIdentity(command);
  if(command.worldId!==this.worldId)throw fail('INVALID_COMMIT');
  const commandCopy=clone(command),inputReceipt=clone(receipt),inputSnapshot=clone(snapshot),fingerprint=canonical(commandCopy);
  return this.transaction(['worlds','receipts','pending'],'readwrite',async get=>{
   const current=this.validateRow(await request(get('worlds').get(this.base)));
   const key=[...this.base,commandCopy.id],old=await request(get('receipts').get(key));
   if(old){
    validateReceipt(old.receipt);
    if(old.fingerprint===fingerprint)return {duplicate:true,receipt:old.receipt,current};
    return {duplicate:false,conflict:true,receipt:{commandId:commandCopy.id,status:'rejected',appliedTick:current.snapshot.tick,commandRevision:current.snapshot.commandRevision,errorCode:'COMMAND_ID_REUSE'},current};
   }
   const receiptCopy=validateReceipt(inputReceipt),next=validateWorld(inputSnapshot);
   if(receiptCopy.commandId!==commandCopy.id||next.worldId!==this.worldId||!whole(expectedLocalRevision))throw fail('INVALID_COMMIT');
   if(current.localRevision!==expectedLocalRevision)throw fail('LOCAL_REVISION_CONFLICT');
   if(next.storageRevision!==current.snapshot.storageRevision)throw fail('STORAGE_REVISION_MUTATION');
   if(receiptCopy.status==='accepted'){
    validateCommand(commandCopy);
    if(commandCopy.expectedCommandRevision!==undefined&&commandCopy.expectedCommandRevision!==current.snapshot.commandRevision)throw fail('STALE_REVISION');
    if(next.commandRevision!==current.snapshot.commandRevision+1||receiptCopy.commandRevision!==next.commandRevision||next.tick<current.snapshot.tick||receiptCopy.appliedTick!==next.tick)throw fail('INVALID_ACCEPTED_COMMIT');
   }else{
    if(receiptCopy.errorCode==='COMMAND_ID_REUSE')throw fail('INVALID_REUSE_RECEIPT');
    if(receiptCopy.commandRevision!==current.snapshot.commandRevision||receiptCopy.appliedTick!==current.snapshot.tick||canonical(next)!==canonical(current.snapshot))throw fail('REJECTION_MUTATED_STATE');
   }
   if(!whole(current.localRevision+1)||!whole(current.receiptCount+1))throw fail('REVISION_OVERFLOW');
   const world={...current,localRevision:current.localRevision+1,receiptCount:current.receiptCount+1,snapshot:next};
   const durable={scope:this.scope,worldId:this.worldId,id:commandCopy.id,command:commandCopy,fingerprint,receipt:receiptCopy,localRevision:world.localRevision};
   const operation={...durable,kind:'command',baseStorageRevision:current.snapshot.storageRevision};
   await request(get('worlds').put(world,this.base));
   await request(get('receipts').add(durable,key));
   await request(get('pending').add(operation,[...this.base,world.localRevision,'command:'+commandCopy.id]));
   return {duplicate:false,receipt:receiptCopy,current:world};
  });
 }
}
