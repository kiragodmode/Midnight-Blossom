const vm=require("node:vm"), fs=require("node:fs"), assert=require("node:assert/strict");
const source=fs.readFileSync(__dirname+"/mock.html","utf8"), scripts=[...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
const uid="00000000-0000-0000-0000-000000000001", cache=new Map();
let row=null, requests=[];
const localStorage={getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)};
const tab=new Map(),sessionStorage={getItem:k=>tab.get(k)||null,setItem:(k,v)=>tab.set(k,v),removeItem:k=>tab.delete(k)};
const fetcher=async(url,{method,body})=>{
 requests.push({url,method});const r=(data,status=200)=>new Response(JSON.stringify(data),{status});
 if(url.includes("grant_type=password")){assert.equal(JSON.parse(body).password,"test-only");return r({access_token:"test-access",refresh_token:"test-refresh",expires_in:3600,user:{id:uid}})}
 if(url.includes("/logout"))return r({});
 if(url.includes("/auth/v1/user"))return r({id:uid});
 if(method==="GET")return r(row?[row]:[]);
 const p=JSON.parse(body);if(method==="POST"){assert.equal(row,null);row=p;return r([row],201)}
 if(method==="PATCH"){assert.deepEqual(Object.keys(p).sort(),["revision","state"]);assert.equal(p.revision,row.revision+1);row={...row,...p};return r([row]);}
 throw Error("unexpected request");
};
function makePage(){
 const create=(id)=>({id,hidden:false,style:{},value:"",textContent:"",checked:false,disabled:false,dataset:{},classList:{toggle(){},add(){},remove(){}},handlers:{},addEventListener(n,cb){this.handlers[n]=cb},getContext(){return{setTransform(){}}}});
 const els=Object.fromEntries([...source.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],create(m[1])]));
 for(const id of ["modal","marketModal","mvConflict"])els[id].hidden=true;
 const d={getElementById:id=>els[id]||null,querySelectorAll:()=>[],addEventListener(){}};
 const ctx=vm.createContext({console,document:d,localStorage,sessionStorage,fetch:fetcher,Response,URL,URLSearchParams,AbortController,TextEncoder,Blob,Date,performance:{now:()=>0},innerWidth:390,innerHeight:844,devicePixelRatio:1,requestAnimationFrame(){},addEventListener(){},setTimeout:()=>1,clearTimeout(){},confirm:()=>true});
 els.mvRemember.checked=true;ctx.window=ctx;for(const script of scripts)vm.runInContext(script,ctx);return {ctx,els};
}
async function login(page){const {els}=page;await new Promise(r=>setImmediate(r));els.mvEmail.value="owner@example.invalid";els.mvPassword.value="test-only";await els.mvForm.handlers.submit({preventDefault(){}});assert.equal(els.mvError.textContent,"");assert.equal(els.mvLogin.hidden,true);assert.equal(els.mvPassword.value,"")}
(async()=>{
 assert.equal(scripts.length,2);
 let p=makePage();assert.equal(p.els.mvLogin.hidden,false);assert.equal(p.els.resetFarm,undefined);assert.ok(source.includes("AGRICULTURE 0.0.2 · EXPERIMENTAL"));
 await login(p);assert.equal(row.revision,1);p.els.buy.onclick();await p.els.mvSync.onclick();assert.equal(row.state.cash,225);assert.equal(row.state.seeds,13);
 p=makePage();assert.equal(p.els.mvLogin.hidden,false);for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));assert.equal(p.els.mvLogin.hidden,true);assert.ok(requests.some(r=>r.url.endsWith("/auth/v1/user")));assert.equal(p.els.cash.textContent,"$225");assert.equal(p.els.seeds.textContent,13);assert.equal(row.revision,2);
 assert.equal(requests.filter(r=>r.method==="POST"&&r.url.includes("miniverse_world_saves")).length,1);
 await p.els.mvLogout.onclick();assert.equal(p.els.mvLogin.hidden,false);assert.equal(tab.size,0);assert.ok(![...cache.values()].some(s=>s.includes("test-only")||s.includes("test-access")||s.includes("test-refresh")));
 console.log("PASS: integrated built HTML scripts in VM DOM harness; first sign-in creates one row, Buy action saves, same-tab reload revalidates Auth and restores exact farm, signout gates and password and tokens never persist in localStorage; logout clears tab session, reset absent. Browser rendering NOT tested.");
})().catch(e=>{console.error(e);process.exit(1)})
