/* MiniVerse owner-only save lane. No external SDK, secrets or permanent tokens. */
(function(root) {
"use strict";
const worldId="agriculture", legacyKey="miniverse.agriculture.save.v1", maxBytes=256*1024;
const clone=x=>JSON.parse(JSON.stringify(x)), integer=x=>Number.isSafeInteger(x)&&x>=0;
function canonical(x){return x&&typeof x==="object"?(Array.isArray(x)?"["+x.map(canonical).join(",")+"]":"{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canonical(x[k])).join(",")+"}"):JSON.stringify(x)}
function validateV1(s){
 if(!s||s.version!==1||!["Ren","Calla"].includes(s.character)||!["cash","seeds","wheat","harvests"].every(k=>integer(s[k]))||!Number.isFinite(s.tick)||s.tick<0||!s.plots||Object.keys(s.plots).length!==18||!s.positions)throw Error("Invalid or unsupported legacy save.");
 for(let y=3;y<=5;y++)for(let x=3;x<=8;x++){let p=s.plots[x+","+y];if(!p||![null,"wheat"].includes(p.crop)||typeof p.water!=="boolean"||!Number.isFinite(p.growth)||p.growth<0||p.growth>12)throw Error("Invalid crop save.");}
 for(let c of ["Ren","Calla"]){let p=s.positions[c];if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>12||p.y<0||p.y>12)throw Error("Invalid character position.");}
 if(new TextEncoder().encode(JSON.stringify(s)).length>maxBytes)throw Error("Save too large.");return clone(s);
}
function migrateV1(s,{id=worldId,revision=0}={}){
 s=validateV1(s);if(!integer(revision))throw Error("Invalid revision.");
 // Legacy uses elapsed seconds. One simulation tick = 1/1000 second; keep original exact fractional elapsed value for reversibility.
 return {schemaVersion:2,worldId:id,revision,tick:Math.floor(s.tick*1000),seed:0,activeCharacter:s.character,positions:Object.fromEntries(["Ren","Calla"].map(c=>[c,{x:s.positions[c].x,z:s.positions[c].y}])),plots:Object.fromEntries(Object.entries(s.plots).map(([id,p])=>{let [x,z]=id.split(",").map(Number);return[id,{x,z,cropId:p.crop,watered:p.water,growth:p.growth}]})),inventory:{wheatSeed:s.seeds,wheat:s.wheat},economy:{coins:s.cash},statistics:{harvests:s.harvests},entities:{},settings:{legacyElapsedSeconds:s.tick}};
}
class CloudError extends Error{constructor(message,status=0,code="cloud"){super(message);this.status=status;this.code=code}}
class Api{
 constructor(config,fetcher=globalThis.fetch,sessionStorage=null){if(!config||!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(config.url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.key))throw Error("Cloud configuration unavailable.");this.url=config.url;this.key=config.key;if(typeof fetcher!=="function")throw Error("Browser network API unavailable.");this.fetcher=fetcher.bind(globalThis);this.session=null;this.sessionStorage=sessionStorage;this.sessionKey="miniverse.auth.tab:"+this.url;this.remember=false;}
 async request(path,{method="GET",body,auth=false,prefer}={}){
  const headers={apikey:this.key,Accept:"application/json"};if(body!==undefined)headers["Content-Type"]="application/json";
  if(auth){await this.ensure();headers.Authorization="Bearer "+this.session.access_token}
  if(prefer)headers.Prefer=prefer;
  let response;const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),15000);
  try{response=await this.fetcher(this.url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",credentials:"omit",redirect:"error",signal:abort.signal});}
  catch(err){
   const signingIn=path.startsWith("/auth/v1/token?grant_type=password"), timedOut=abort.signal.aborted||err?.name==="AbortError";
   if(timedOut)throw new CloudError(signingIn?"Login timed out. Please retry.":"Cloud request timed out; local progress kept.",0,"timeout");
   if(err?.name==="TypeError")throw new CloudError(signingIn?"Cannot reach the login service (browser/network). Check connection and retry.":"Cloud connection failed (browser/network); local progress kept.",0,"browser_network");
   throw new CloudError(signingIn?"Login service unavailable. Please retry.":"Cloud connection unavailable; local progress kept.",0,"network");
  }finally{clearTimeout(timeout);}
  if(!response.ok)throw new CloudError(response.status===401?"Session expired. Sign in again.":response.status===403?"This account has no save access.":response.status===409?"Cloud save conflict.":response.status===429?"Cloud rate limit; retry later.":"Cloud request failed ("+response.status+").",response.status);
  if(response.status===204)return null;try{return await response.json()}catch{throw new CloudError("Cloud returned an unexpected response.");}
 }
 setSession(s,expected){if(!s||typeof s.access_token!=="string"||typeof s.refresh_token!=="string"||!s.user||!/^([a-f0-9]{8}-){1}[a-f0-9-]{27}$/i.test(s.user.id)||expected&&s.user.id!==expected)throw new CloudError("Invalid account session.");this.session={access_token:s.access_token,refresh_token:s.refresh_token,user:{id:s.user.id},expiresAt:Date.now()+Math.max(0,Number(s.expires_in)||3600)*1000};this.persistSession();}
 async login(email,password,remember=false){this.clear();this.remember=!!remember;const s=await this.request("/auth/v1/token?grant_type=password",{method:"POST",body:{email,password}});this.setSession(s);return this.session.user.id}
 async ensure(){if(!this.session)throw new CloudError("Sign in required.",401);if(Date.now()<this.session.expiresAt-30000)return;if(!this.refreshing){const uid=this.session.user.id,refresh_token=this.session.refresh_token;this.refreshing=(async()=>{let s=await this.request("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token}});this.setSession(s,uid)})().finally(()=>this.refreshing=null)}await this.refreshing}
 persistSession(){if(this.remember&&this.session&&this.sessionStorage)try{this.sessionStorage.setItem(this.sessionKey,JSON.stringify(this.session));}catch{}}
 async resume(){
  if(!this.sessionStorage)return null;let raw;try{raw=this.sessionStorage.getItem(this.sessionKey)}catch{return null}if(!raw)return null;
  try{
   const x=JSON.parse(raw);if(!x||typeof x.access_token!=="string"||typeof x.refresh_token!=="string"||!x.user||!/^([a-f0-9]{8}-){1}[a-f0-9-]{27}$/i.test(x.user.id)||!Number.isFinite(x.expiresAt))throw new CloudError("Invalid saved session.",401);
   this.remember=true;this.session={access_token:x.access_token,refresh_token:x.refresh_token,user:{id:x.user.id},expiresAt:x.expiresAt};
   const verified=await this.request("/auth/v1/user",{auth:true});if(!verified||verified.id!==this.session.user.id)throw new CloudError("Session account mismatch.",401);this.persistSession();return verified.id;
  }catch(e){if(e.status===401||e.status===403||e.status===400||e instanceof SyntaxError)this.clear();else this.session=null;throw e}
 }
 clear(){this.session=null;this.remember=false;try{this.sessionStorage?.removeItem(this.sessionKey)}catch{}}
 async logout(){try{if(this.session)await this.request("/auth/v1/logout?scope=local",{method:"POST",auth:true})}finally{this.clear()}}
 query(uid,revision){const q=new URLSearchParams({user_id:"eq."+uid,world_id:"eq."+worldId,select:"user_id,world_id,revision,state,updated_at"});if(revision!==undefined)q.set("revision","eq."+revision);return "/rest/v1/miniverse_world_saves?"+q}
 row(rows,uid){if(!Array.isArray(rows)||rows.length>1)throw new CloudError("Unexpected save response.");if(!rows.length)return null;const r=rows[0];if(r.user_id!==uid||r.world_id!==worldId||!integer(r.revision)||r.revision<1)throw new CloudError("Invalid cloud save revision.");return {...r,state:validateV1(r.state)}}
 async read(uid){return this.row(await this.request(this.query(uid),{auth:true}),uid)}
 async insert(uid,state){const row=this.row(await this.request("/rest/v1/miniverse_world_saves",{method:"POST",auth:true,prefer:"return=representation",body:{user_id:uid,world_id:worldId,revision:1,state:validateV1(state)}}),uid);if(!row||row.revision!==1||canonical(row.state)!==canonical(state))throw new CloudError("Initial save not verified.");return row}
 async patch(uid,state,revision){const row=this.row(await this.request(this.query(uid,revision),{method:"PATCH",auth:true,prefer:"return=representation",body:{revision:revision+1,state:validateV1(state)}}),uid);if(!row)throw new CloudError("Cloud has a different revision.",409);if(row.revision!==revision+1||canonical(row.state)!==canonical(state))throw new CloudError("Save receipt not verified.");return row}
}
class Controller{
 constructor({api,storage,fresh,onState=()=>{},onStatus=()=>{},onConflict=()=>{},delay=15000}){this.api=api;this.storage=storage;this.fresh=fresh;this.onState=onState;this.onStatus=onStatus;this.onConflict=onConflict;this.delay=delay;this.active=false;this.conflict=false;this.generation=0;this.timer=null;this.busy=false;this.wait=delay;}
 key(uid=this.uid){return "miniverse.save.v1:"+this.api.url.split("://")[1]+":"+uid+":"+worldId}
 readCache(uid){let raw=this.storage.getItem(this.key(uid));if(!raw)return null;let c=JSON.parse(raw);if(c.uid!==uid||!integer(c.revision)||c.revision<1||typeof c.dirty!=="boolean")throw Error("Local account cache is invalid; export or recover it before continuing.");c.state=validateV1(c.state);if(c.sent){if(!integer(c.sent.revision)||c.sent.revision!==c.revision)throw Error("Uncertain local send revision.");c.sent.state=validateV1(c.sent.state);}return c}
 persist(){try{this.storage.setItem(this.key(),JSON.stringify(this.cache));return true}catch{this.onStatus("Local storage unavailable; export a backup.");return false}}
 backup(){return clone(this.cache?.state||this.fresh())}
 async login(email,password,importLegacy=false,remember=false){
  if(this.active||this.busy)throw Error("Another session is active.");
  this.generation++;const uid=await this.api.login(email,password,remember);return this.activate(uid,importLegacy);
 }
 async resume(){
  if(this.active||this.busy)throw Error("Another session is active.");
  this.generation++;const uid=await this.api.resume();if(!uid)return false;await this.activate(uid,false,true);return true;
 }
 async activate(uid,importLegacy=false,resuming=false){this.uid=uid;
  try{
   const local=this.readCache(uid),remote=await this.api.read(uid);this.conflict=false;
   if(!remote){if(resuming)throw Error("Cloud save not found. Sign in and choose whether to import the previous farm.");if(local)throw Error("Cloud save is missing but a local account backup exists. No overwrite performed.");
    let state=this.fresh();if(importLegacy){const raw=this.storage.getItem(legacyKey);if(raw)state=validateV1(JSON.parse(raw));}
    const first=await this.api.insert(uid,state);this.cache={uid,revision:first.revision,state:first.state,dirty:false,sent:null};
   }else if(local&&local.dirty){
    if(local.sent&&remote.revision===local.sent.revision+1&&canonical(remote.state)===canonical(local.sent.state)){this.cache={...local,revision:remote.revision,sent:null,dirty:canonical(remote.state)!==canonical(local.state)};}
    else if(remote.revision===local.revision)this.cache=local;
    else{this.cache=local;this.remote=remote;this.conflict=true;}
   }else this.cache={uid,revision:remote.revision,state:remote.state,dirty:false,sent:null};
   this.active=true;this.wait=this.delay;this.persist();this.onState(clone(this.cache.state));if(this.conflict)this.raiseConflict();else{this.onStatus(this.cache.dirty?"Local progress queued":"Cloud saved · r"+this.cache.revision);if(this.cache.dirty)this.schedule();}
  }catch(e){this.api.clear();this.uid=null;this.cache=null;this.active=false;throw e}
 }
 update(state){if(!this.active||!this.cache||this.conflict)return;const snapshot=validateV1(state);if(canonical(snapshot)===canonical(this.cache.state))return;this.cache.state=snapshot;this.cache.dirty=true;this.persist();this.onStatus("Saved locally · sync queued");this.schedule()}
 schedule(){if(!this.active||this.conflict||this.busy||this.timer||!this.cache?.dirty)return;this.timer=setTimeout(()=>{this.timer=null;void this.flush()},this.wait);}
 raiseConflict(){this.conflict=true;this.onStatus("Cloud conflict · local backup retained");this.onConflict(clone(this.cache.state),this.remote?clone(this.remote.state):null)}
 async flush(){if(!this.active||this.conflict||this.busy||!this.cache?.dirty)return false;clearTimeout(this.timer);this.timer=null;this.busy=true;const g=this.generation;
  try{
   // Resolve a previous uncertain send before attempting a new write.
   if(this.cache.sent){let r=await this.api.read(this.uid);if(g!==this.generation)return false;if(r&&r.revision===this.cache.sent.revision+1&&canonical(r.state)===canonical(this.cache.sent.state)){this.cache.revision=r.revision;this.cache.dirty=canonical(this.cache.state)!==canonical(r.state);this.cache.sent=null;this.persist()}else if(r&&r.revision===this.cache.revision){this.cache.sent=null;this.persist()}else{this.remote=r;this.raiseConflict();return false;}}
   if(!this.cache.dirty){this.onStatus("Cloud saved · r"+this.cache.revision);return true;}
   const sent={revision:this.cache.revision,state:clone(this.cache.state)};this.cache.sent=sent;if(!this.persist()){this.cache.sent=null;this.onStatus("Cannot safely sync without a local backup.");return false;}
   const row=await this.api.patch(this.uid,sent.state,sent.revision);if(g!==this.generation)return false;
   this.cache.revision=row.revision;this.cache.sent=null;this.cache.dirty=canonical(row.state)!==canonical(this.cache.state);this.persist();this.wait=this.delay;this.onStatus(this.cache.dirty?"Local progress queued":"Cloud saved · r"+row.revision);return true;
  }catch(e){if(g!==this.generation)return false;
   if(e.status===409){try{this.remote=await this.api.read(this.uid)}catch{this.remote=null}this.raiseConflict()}
   else{this.wait=Math.min(120000,Math.max(this.delay,this.wait*2));this.onStatus(e.message||"Offline · progress saved locally");if(e.status===401||e.status===403){this.onStatus("Sign in again to sync; local backup retained.");this.wait=120000;}}
   return false;
  }finally{this.busy=false;if(g===this.generation)this.schedule();}
 }
 async useCloud(){if(!this.active||!this.conflict)throw Error("No conflict to resolve.");let remote=await this.api.read(this.uid);if(!remote)throw Error("Cloud save missing; local backup retained.");const backupKey=this.key()+":conflict:"+Date.now();this.storage.setItem(backupKey,JSON.stringify(this.cache));this.cache={uid:this.uid,revision:remote.revision,state:remote.state,dirty:false,sent:null};this.conflict=false;this.remote=null;this.persist();this.onState(clone(remote.state));this.onStatus("Cloud save loaded; local conflict backed up.");}
 async logout(){if(this.busy)throw Error("Sync in progress. Please wait.");clearTimeout(this.timer);this.timer=null;this.generation++;this.active=false;this.conflict=false;this.uid=null;this.cache=null;this.remote=null;try{await this.api.logout()}catch{this.api.clear()}this.onState(this.fresh());this.onStatus("Signed out")}
}
root.MiniVerseCloud={Api,Controller,validateV1,migrateV1,canonical,legacyKey};if(typeof module==="object")module.exports=root.MiniVerseCloud;
})(typeof globalThis!=="undefined"?globalThis:this);
