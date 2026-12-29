// Browser-safe validation of ratified v0.2 Agriculture envelope and protocol.
// Normative contract: 8a91552328f6fa1735d5f31133b998bcceea21c1.
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const keys=(o,required,optional=[])=>plain(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
const must=(ok,why='INVALID_PAYLOAD')=>{if(!ok)throw Error(why);};
export const opaque=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
export const tiles=Array.from({length:18},(_,i)=>(3+i%6)+','+(3+Math.floor(i/6)));
const position=p=>keys(p,['x','z'])&&whole(p.x)&&whole(p.z)&&p.x<=12000&&p.z<=12000;
export function canonical(x){
 if(x===null||typeof x==='boolean'||typeof x==='string'||typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
 if(Array.isArray(x)){must(Object.keys(x).length===x.length);return '['+x.map(canonical).join(',')+']';}
 if(plain(x))return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
 throw Error('INVALID_JSON');
}
export function validateWorld(w){
 must(keys(w,['schemaVersion','worldId','simulationVersion','contentVersion','tick','commandRevision','storageRevision','seed','modules'])&&w.schemaVersion===2&&opaque(w.worldId)&&w.simulationVersion===1&&w.contentVersion==='0.1.0'&&[w.tick,w.commandRevision,w.storageRevision].every(whole)&&whole(w.seed)&&w.seed>=1&&w.seed<=4294967295&&keys(w.modules,['core','agriculture']),'INCOMPATIBLE_VERSION');
 const {core,agriculture:a}=w.modules;must(keys(core,['version','data'])&&core.version===1&&keys(core.data,['activeCharacter','positions','movementTargets']));
 const c=core.data;must(['Ren','Calla'].includes(c.activeCharacter)&&keys(c.positions,['Ren','Calla'])&&Object.values(c.positions).every(position)&&keys(c.movementTargets,[],['Ren','Calla'])&&Object.values(c.movementTargets).every(position));
 must(keys(a,['version','data'])&&a.version===1&&keys(a.data,['inventory','economy','plots','harvests']));
 const d=a.data;must(keys(d.inventory,['wheat_seed','wheat'])&&Object.values(d.inventory).every(whole)&&keys(d.economy,['coins'])&&whole(d.economy.coins)&&whole(d.harvests)&&keys(d.plots,tiles));
 for(const p of Object.values(d.plots))must(keys(p,['cropId','watered','growthTicks'])&&[null,'wheat'].includes(p.cropId)&&typeof p.watered==='boolean'&&whole(p.growthTicks)&&p.growthTicks<=240&&(p.cropId!==null||(!p.watered&&p.growthTicks===0)));
 canonical(w);return w;
}
export function validateCommandIdentity(c){
 must(plain(c)&&opaque(c.id)&&opaque(c.worldId)&&opaque(c.actorId));
 canonical(c);return c;
}
export function validateCommand(c){
 validateCommandIdentity(c);must(keys(c,['id','worldId','actorId','type','payload'],['expectedCommandRevision'])&&(!Object.hasOwn(c,'expectedCommandRevision')||whole(c.expectedCommandRevision)));
 const p=c.payload;
 switch(c.type){
 case 'core/select-character':must(keys(p,['character'])&&['Ren','Calla'].includes(p.character));break;
 case 'core/move':must(position(p));break;
 case 'agriculture/plant':must(keys(p,['tileId','cropId'])&&tiles.includes(p.tileId)&&p.cropId==='wheat');break;
 case 'agriculture/water':case 'agriculture/harvest':must(keys(p,['tileId'])&&tiles.includes(p.tileId));break;
 case 'agriculture/buy-seeds':must(keys(p,['quantity'])&&whole(p.quantity)&&p.quantity>=5&&p.quantity<=1000000&&p.quantity%5===0);break;
 case 'agriculture/sell-wheat':must(keys(p,['quantity'])&&whole(p.quantity)&&p.quantity>=1&&p.quantity<=1000000);break;
 default:throw Error('INVALID_PAYLOAD');
 }return c;
}
export function validateReceipt(r){
 must(keys(r,['commandId','status','appliedTick','commandRevision'],['errorCode'])&&opaque(r.commandId)&&whole(r.appliedTick)&&whole(r.commandRevision));
 if(r.status==='accepted')must(!Object.hasOwn(r,'errorCode'));
 else must(r.status==='rejected'&&['INVALID_PAYLOAD','UNAUTHORIZED','INSUFFICIENT_FUNDS','NOT_READY','STALE_REVISION','CONFLICT','INCOMPATIBLE_VERSION','COMMAND_ID_REUSE'].includes(r.errorCode));
 canonical(r);return r;
}
export function migrateV1(s,worldId='agriculture'){
 const num=n=>Number.isFinite(n)&&n>=0;
 must(opaque(worldId)&&s?.version===1&&[s.cash,s.seeds,s.wheat,s.harvests].every(whole)&&num(s.tick)&&['Ren','Calla'].includes(s.character)&&plain(s.plots)&&Object.keys(s.plots).length===18,'INVALID_LEGACY');
 canonical(s);
 let positions={};for(const c of ['Ren','Calla']){let p=s.positions?.[c];must(p&&num(p.x)&&num(p.y)&&p.x<=12&&p.y<=12,'INVALID_POSITION');positions[c]={x:Math.round(p.x*1000),z:Math.round(p.y*1000)};}
 let plots={};for(const k of tiles){let p=s.plots[k];must(p&&[null,'wheat'].includes(p.crop)&&typeof p.water==='boolean'&&num(p.growth)&&p.growth<=12&&(p.crop!==null||(!p.water&&p.growth===0)),'INVALID_PLOT');plots[k]={cropId:p.crop,watered:p.water,growthTicks:Math.min(240,Math.floor(p.growth*20))};}
 let tick=Math.floor(s.tick*20);must(whole(tick),'INVALID_TICK');
 return validateWorld({schemaVersion:2,worldId,simulationVersion:1,contentVersion:'0.1.0',tick,commandRevision:0,storageRevision:0,seed:1,modules:{core:{version:1,data:{activeCharacter:s.character,positions,movementTargets:{}}},agriculture:{version:1,data:{inventory:{wheat_seed:s.seeds,wheat:s.wheat},economy:{coins:s.cash},plots,harvests:s.harvests}}}});
}
