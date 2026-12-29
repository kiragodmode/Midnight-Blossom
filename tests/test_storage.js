const assert=require('node:assert/strict');
const {Api,Controller,validateV1,migrateV1,canonical,legacyKey}=require('../src/cloud/storage.js');
const uid='00000000-0000-0000-0000-000000000001', other='00000000-0000-0000-0000-000000000002';
const fresh=()=>({version:1,cash:240,seeds:8,wheat:0,harvests:0,tick:0,character:"Ren",plots:Object.fromEntries(Array.from({length:18},(_,i)=>{const x=3+i%6,y=3+Math.floor(i/6);return [x+","+y,{crop:null,water:false,growth:0}]})),positions:{Ren:{x:2,y:7},Calla:{x:7,y:8}}});
const copy=x=>JSON.parse(JSON.stringify(x));
class Storage{constructor(){this.m=new Map()}getItem(k){return this.m.get(k)||null}setItem(k,v){this.m.set(k,v)}removeItem(k){this.m.delete(k)}}
let row=null,authorized=true,network=true,loseResponse=false,calls=[],activeUid=uid;
function mockFetch(url,{method,headers,body}){calls.push({url,method,body});if(!network)throw Error("offline");let r=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
 if(url.includes("grant_type=password")||url.includes("grant_type=refresh_token"))return r({access_token:"mock",refresh_token:"mock-refresh",expires_in:3600,user:{id:activeUid}});
 if(url.includes("/logout"))return r({});
 if(url.includes("/auth/v1/user"))return authorized?r({id:activeUid}):r({},401);
 if(!authorized)return method==="POST"?r({},403):r([]);
 if(method==="GET")return r(row?[row]:[]);
 const p=JSON.parse(body);
 if(method==="POST"){if(row)return r({},409);row={...p,updated_at:"mock"};return r([row],201)}
 if(method==="PATCH"){assert.deepEqual(Object.keys(p).sort(),["revision","state"]);const q=new URL(url).searchParams;assert.equal(q.get("user_id"),"eq."+activeUid);assert.equal(q.get("world_id"),"eq.agriculture");if(!row||q.get("revision")!=="eq."+row.revision)return r([]);assert.equal(p.revision,row.revision+1);row={...row,...p};if(loseResponse){loseResponse=false;throw Error("response lost")}return r([row]);}
 throw Error("unexpected method");
}
(async()=>{
 // Browser native functions have receiver checks; unbound Api.fetcher used to be invoked with Api as receiver.
 const cfg={url:"https://mock.invalid",key:"sb_publishable_fixture_only"};
 function nativeLike(url,opts){if(this!==globalThis)throw new TypeError("Illegal invocation");return mockFetch(url,opts)}
 const bound=new Api(cfg,nativeLike);assert.equal(await bound.login("owner@example.invalid","fixture"),uid);bound.clear();
 const broken=new Api(cfg,function(){throw new TypeError("sensitive detail must not be exposed")});let err;try{await broken.login("owner@example.invalid","fixture")}catch(e){err=e}
 assert.equal(err.code,"browser_network");assert.ok(!err.message.includes("sensitive detail"));assert.ok(err.message.includes("login service"));
 const timeout=new Api(cfg,function(){const abort=new Error("private details");abort.name="AbortError";throw abort});await assert.rejects(()=>timeout.login("owner@example.invalid","fixture"),e=>e.code==="timeout"&&!e.message.includes("private details"));
 let a=fresh();a.cash=517;a.wheat=9;a.tick=12.34567;a.character="Calla";a.positions.Calla={x:4.2,y:8.1};a.plots["3,3"]={crop:"wheat",water:true,growth:7};
 assert.deepEqual(validateV1(a),a);assert.notEqual(canonical(a),canonical(fresh()));const normalized=migrateV1(a,{revision:5});assert.equal(normalized.tick,12345);assert.equal(normalized.settings.legacyElapsedSeconds,a.tick);assert.deepEqual(normalized.positions.Calla,{x:4.2,z:8.1});assert.equal(normalized.economy.coins,517);assert.equal(normalized.plots["3,3"].growth,7);assert.equal(normalized.inventory.wheat,9);
 assert.throws(()=>validateV1({...a,cash:-1}));assert.throws(()=>validateV1({...a,version:3}));assert.throws(()=>validateV1({...a,tick:Infinity}));
 const storage=new Storage();const raw=JSON.stringify(a);storage.setItem(legacyKey,raw);
 const make=()=>new Controller({api:new Api({url:"https://mock.invalid",key:"sb_publishable_fixture_only"},mockFetch),storage,fresh,delay:1000000});
 let c=make();await c.login('owner@example.invalid','fixture',true);assert.equal(row.revision,1);assert.equal(row.state.cash,517);assert.equal(storage.getItem(legacyKey),raw);assert.equal(c.cache.uid,uid);
 let b=copy(a);b.cash=600;c.update(b);network=false;await c.flush();assert.equal(c.cache.dirty,true);assert.equal(row.state.cash,517);await c.logout();assert.equal(c.active,false);network=true;c=make();await c.login('owner@example.invalid','fixture');assert.equal(c.cache.state.cash,600);await c.flush();assert.equal(row.revision,2);assert.equal(row.state.cash,600);
 let d=copy(b);d.cash=630;c.update(d);loseResponse=true;assert.equal(await c.flush(),false);assert.equal(row.revision,3);assert.equal(c.cache.sent.revision,2);await c.flush();assert.equal(c.cache.revision,3);assert.equal(c.cache.dirty,false);assert.equal(row.revision,3);
 let e=copy(d);e.cash=900;c.update(e);row.revision=4;row.state.cash=1200;await c.flush();assert.equal(c.conflict,true);assert.equal(c.backup().cash,900);assert.equal(row.state.cash,1200);await c.useCloud();assert.equal(c.cache.state.cash,1200);assert.equal(c.conflict,false);assert.ok([...storage.m.keys()].some(k=>k.includes(":conflict:")));await c.logout();
 activeUid=other;authorized=false;c=make();await assert.rejects(()=>c.login('other@example.invalid','fixture',true));assert.equal(c.active,false);assert.equal(c.uid,null);assert.equal(row.state.cash,1200);assert.equal(storage.getItem(legacyKey),raw);assert.equal(storage.getItem(c.key(other)),null);
 // A remembered tab is revalidated, never creates a new cloud save automatically.
 activeUid=uid;authorized=true;const tab=new Storage(),makeTab=()=>new Controller({api:new Api({url:"https://mock.invalid",key:"sb_publishable_fixture_only"},mockFetch,tab),storage,fresh,delay:1000000});
 let remembered=makeTab();await remembered.login("owner@example.invalid","fixture",true,true);assert.ok(tab.getItem(remembered.api.sessionKey));
 let resumed=makeTab();assert.equal(await resumed.resume(),true);assert.equal(resumed.cache.state.cash,1200);
 row=null;let missing=makeTab();const insertsBefore=calls.filter(r=>r.method==="POST"&&r.url.includes("miniverse_world_saves")).length;await assert.rejects(()=>missing.resume());assert.equal(missing.active,false);assert.equal(calls.filter(r=>r.method==="POST"&&r.url.includes("miniverse_world_saves")).length,insertsBefore);assert.equal(storage.getItem(legacyKey),raw);assert.equal(tab.getItem(missing.api.sessionKey),null);
 // An expired/revoked session clears this tab and is not accepted offline.
 tab.setItem("miniverse.auth.tab:https://mock.invalid",JSON.stringify({access_token:"mock",refresh_token:"mock-refresh",expiresAt:Date.now()+50000,user:{id:uid}}));authorized=false;let invalid=makeTab();await assert.rejects(()=>invalid.resume());assert.equal(invalid.active,false);assert.equal(tab.getItem(invalid.api.sessionKey),null);
 assert.ok(!Array.from(storage.m.values()).some(v=>v.includes('mock-refresh')||v.includes('fixture')));
 console.log('PASS: native fetch receiver bind, timeout vs browser/network error redaction, validation/migration, legacy preserved, initial insert, offline cache/reload, CAS filters, uncertain receipt recovery, conflict/backup, unauthorized account isolation, same-tab revalidation, missing remote guard, invalid token clear, no credentials in localStorage.');
})().catch(e=>{console.error(e);process.exit(1)});
