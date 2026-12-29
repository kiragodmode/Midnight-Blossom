import fs from 'node:fs';
export const TICK_MS=50, GROWTH_TICKS=240, SUBUNITS=1000;
export const canonical=x=>{if(x===null||typeof x==='boolean'||typeof x==='string')return JSON.stringify(x);if(typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';if(x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype)return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';throw Error('invalid JSON')};
const whole=n=>Number.isSafeInteger(n)&&n>=0, num=n=>Number.isFinite(n)&&n>=0;
export function migrateV1(s,worldId='agriculture'){
 if(s?.version!==1||![s.cash,s.seeds,s.wheat,s.harvests].every(whole)||!num(s.tick)||!['Ren','Calla'].includes(s.character)||Object.keys(s.plots??{}).length!==18)throw Error('INVALID_LEGACY');
 let positions={};for(const c of ['Ren','Calla']){let p=s.positions?.[c];if(!p||!num(p.x)||!num(p.y)||p.x>12||p.y>12)throw Error('INVALID_POSITION');positions[c]={x:Math.round(p.x*1000),z:Math.round(p.y*1000)};if(positions[c].x>12000||positions[c].z>12000)throw Error('OUT_OF_MAP');}
 let plots={};for(let z=3;z<=5;z++)for(let x=3;x<=8;x++){let k=x+','+z,p=s.plots[k];if(!p||![null,'wheat'].includes(p.crop)||typeof p.water!=='boolean'||!num(p.growth)||p.growth>12||(!p.crop&&(p.water||p.growth!==0)))throw Error('INVALID_PLOT');plots[k]={cropId:p.crop,watered:p.water,growthTicks:Math.min(240,Math.floor(p.growth*20))};}
 let tick=Math.floor(s.tick*20);if(!whole(tick))throw Error('INVALID_TICK');
 return {schemaVersion:2,worldId,simulationVersion:1,contentVersion:'0.1.0',tick,commandRevision:0,storageRevision:0,seed:1,modules:{core:{version:1,data:{activeCharacter:s.character,positions,movementTargets:{}}},agriculture:{version:1,data:{inventory:{wheat_seed:s.seeds,wheat:s.wheat},economy:{coins:s.cash},plots,harvests:s.harvests}}}};
}
const isqrt=n=>{let lo=0n,hi=n+1n;while(hi-lo>1n){let m=(lo+hi)>>1n;if(m*m<=n)lo=m;else hi=m;}return lo;};
const roundDiv=(n,d)=>{let a=n<0n?-n:n,q=(2n*a+d)/(2n*d);return n<0n?-q:q;};
export function move1(p,target){let dx=BigInt(target.x-p.x),dz=BigInt(target.z-p.z),distance2=dx*dx+dz*dz;if(distance2<=135n**2n)return {...target};let d=isqrt(distance2),clamp=n=>Math.max(0,Math.min(12000,n));return {x:clamp(p.x+Number(roundDiv(dx*135n,d))),z:clamp(p.z+Number(roundDiv(dz*135n,d)))};}
export function rng(s){if(!Number.isInteger(s)||s<1||s>4294967295)throw Error('INVALID_SEED');s^=s<<13;s^=s>>>17;s^=s<<5;return s>>>0;}
export function topo(manifests){const m=new Map();for(const x of manifests){if(m.has(x.id)||x.apiVersion!=='0.2')throw Error('INVALID_MODULE');m.set(x.id,x);}for(const x of m.values())for(const [id,v] of Object.entries(x.dependencies)){if(!m.has(id)||m.get(id).version!==v)throw Error('DEPENDENCY');}const out=[],done=new Set();while(out.length<m.size){const next=[...m.values()].filter(x=>!done.has(x.id)&&Object.keys(x.dependencies).every(id=>done.has(id))).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)[0];if(!next)throw Error('CYCLE');out.push(next.id);done.add(next.id);}return out;}
