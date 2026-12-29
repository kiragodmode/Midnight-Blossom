// Deliberately small asynchronous IDB/Web Locks fixture, not a browser polyfill.
// It simulates store transactions, rollback, quota and interruption for adapter tests.
const copy=x=>structuredClone(x),key=k=>JSON.stringify(k);
const compare=(a,b)=>{ // supported compound string/number/array keys only
 if(Array.isArray(a)&&Array.isArray(b)){for(let i=0;i<Math.min(a.length,b.length);i++){const c=compare(a[i],b[i]);if(c)return c;}return a.length-b.length;}
 if(Array.isArray(a))return 1;if(Array.isArray(b))return -1;
 if(typeof a!==typeof b)return typeof a==='number'?-1:1;
 return a<b?-1:a>b?1:0;
};
export const MockKeyRange={bound:(lower,upper)=>({lower,upper})};
class MockRequest{}
class Tx{
 constructor(db,stores,mode){
  this.db=db;this.names=stores;this.mode=mode;this.pending=[];this.active=true;
  db.backend.transactions.push(this);db.backend.start();
 }
 begin(){this.started=true;this.maps=new Map(this.names.map(n=>[n,new Map([...this.db.backend.maps.get(n)].map(([k,v])=>[k,copy(v)]))]));this.drain();}
 objectStore(n){
  if(!this.names.includes(n))throw Error('NotFoundError');
  return {get:k=>this.queue(n,'get',k),getAll:(range,count)=>this.queue(n,'getAll',range,count),add:(v,k)=>this.queue(n,'add',k,v),put:(v,k)=>this.queue(n,'put',k,v)};
 }
 queue(n,op,k,v){
  if(!this.active)throw Error('TransactionInactiveError');
  if(this.mode==='readonly'&&['add','put'].includes(op))throw Error('ReadOnlyError');
  const r=new MockRequest();this.pending.push({n,op,k:copy(k),v:copy(v),r});this.drain();return r;
 }
 drain(){
  if(!this.started||!this.active||this.scheduled)return;
  this.scheduled=true;
  setImmediate(()=>{
   this.scheduled=false;if(!this.active)return;
   const item=this.pending.shift();
   if(!item){this.finish();return;}
   const {n,op,k,v,r}=item,store=this.maps.get(n);
   try{
    if(this.db.backend.failStore===n&&['add','put'].includes(op)){if(this.db.backend.failStoreAfter>0)this.db.backend.failStoreAfter--;else{this.db.backend.failStore=null;throw Object.assign(Error('mock quota'),{name:'QuotaExceededError'});}}
    if(op==='get')r.result=copy(store.get(key(k))?.v);
    else if(op==='getAll')r.result=[...store.values()].filter(e=>!k||compare(e.k,k.lower)>=0&&compare(e.k,k.upper)<=0).sort((a,b)=>compare(a.k,b.k)).slice(0,v??Infinity).map(e=>copy(e.v));
    else{if(op==='add'&&store.has(key(k)))throw Object.assign(Error('constraint'),{name:'ConstraintError'});store.set(key(k),{k,v});r.result=copy(k);}
    r.onsuccess?.();this.drain();
   }catch(e){r.error=e;r.onerror?.();this.error=e;this.onerror?.();this.abort();}
  });
 }
 finish(){
  if(this.db.backend.abortCommit&&this.mode==='readwrite'){this.db.backend.abortCommit=false;this.error=Object.assign(Error('simulated interrupted commit'),{name:'AbortError'});this.abort();return;}
  if(this.mode==='readwrite')for(const n of this.names)this.db.backend.maps.set(n,this.maps.get(n));
  this.active=false;this.oncomplete?.();this.db.backend.end(this);
 }
 abort(){
  if(!this.active)throw Error('InvalidStateError');this.active=false;
  this.error??=Object.assign(Error('aborted'),{name:'AbortError'});
  for(const {r} of this.pending){r.error=this.error;r.onerror?.();}
  this.pending=[];this.onabort?.();this.db.backend.end(this);
 }
}
class Backend{
 constructor(){this.maps=new Map();this.transactions=[];this.running=null;this.failStore=null;this.failStoreAfter=0;this.abortCommit=false;}
 start(){if(this.running||!this.transactions.length)return;this.running=this.transactions[0];setImmediate(()=>{if(this.running?.active)this.running.begin();});}
 end(tx){this.transactions=this.transactions.filter(t=>t!==tx);if(this.running===tx)this.running=null;this.start();}
}
class Db{
 constructor(backend){this.backend=backend;this.closed=false;this.objectStoreNames={contains:n=>backend.maps.has(n)};}
 createObjectStore(n){this.backend.maps.set(n,new Map());}
 transaction(stores,mode){if(this.closed)throw Error('InvalidStateError');return new Tx(this,stores,mode);}
 close(){this.closed=true;}
}
export class MockIDB{
 constructor(){this.databases=new Map();}
 open(name){const r=new MockRequest();setImmediate(()=>{let b=this.databases.get(name);const fresh=!b;if(fresh){b=new Backend();this.databases.set(name,b);}r.result=new Db(b);if(fresh)r.onupgradeneeded?.();r.onsuccess?.();});return r;}
 backend(name){return this.databases.get(name);}
}
export class MockLocks{
 constructor(){this.held=new Set();this.fail=false;}
 async request(name,options,fn){
  if(this.fail)throw Error('mock Web Locks unavailable');
  if(options.mode!=='exclusive'||options.ifAvailable!==true)throw Error('fixture expected exclusive ifAvailable');
  if(this.held.has(name))return fn(null);
  this.held.add(name);
  try{return await fn({name,mode:'exclusive'});}finally{this.held.delete(name);}
 }
}
