// Source-only, synthetic integration adapter. No live authority or production activation.
// Exact peer module bytes are checked before import, and required module registration
// is not optional. A production readiness probe is deliberately separate and fails
// for isolated Atlas context fallback; production authorization always false.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {canonical} from './contract-validation.mjs';
const pins = [
 {url:new URL('./core/core.js',import.meta.url),sha:'a8eee1adee71e3fff67af5900bb589b60b985e921b3cffac66804d2e5660f428'},
 {url:new URL('./agriculture/index.mjs',import.meta.url),sha:'5c1929c6d24b2b4523adddc11f48a054e0c1432ecce7fac0bc1ab8812c509354'}
];
for(const p of pins) if(createHash('sha256').update(readFileSync(p.url)).digest('hex')!==p.sha)throw Error('PIN_MISMATCH');
const core=await import(pins[0].url.href), ag=await import(pins[1].url.href);
if(core.manifest.id!=='core'||core.manifest.stateNamespace!=='core'||ag.manifest.id!=='agriculture'||ag.manifest.stateNamespace!=='agriculture'||typeof core.applySharedCommand!=='function'||typeof core.advanceTick!=='function'||typeof ag.default.register!=='function')throw Error('REQUIRED_KERNEL_MODULE_MISSING');
const opts=Object.freeze({modules:Object.freeze([Object.freeze({...ag.default})])});
const same=(a,b)=>canonical(a)===canonical(b), whole=n=>Number.isSafeInteger(n)&&n>=0;
const errors=new Set(['INVALID_PAYLOAD','UNAUTHORIZED','INSUFFICIENT_FUNDS','NOT_READY','STALE_REVISION','CONFLICT','INCOMPATIBLE_VERSION','COMMAND_ID_REUSE']);
const fail=()=>{throw Error('KERNEL_RESULT_INVALID')};
function validateEnvelope(before,after,expectedTick,expectedRev){
 if(!after||before.worldId!==after.worldId||before.schemaVersion!==after.schemaVersion||
    before.simulationVersion!==after.simulationVersion||before.contentVersion!==after.contentVersion||
    before.storageRevision!==after.storageRevision||after.tick!==expectedTick||after.commandRevision!==expectedRev||
    !after.modules?.core||after.modules.core.version!==2||!after.modules?.agriculture||after.modules.agriculture.version!==1)fail();
}
export function applyPortableCommand(snapshot,command,execution){
 if(!execution||!Object.isFrozen(execution)||execution.actorId!==command.actorId||execution.appliedTick!==snapshot.tick||!whole(execution.eventSequence)||execution.eventSequence<1)fail();
 const source=structuredClone(snapshot), input=structuredClone(command);
 const output=core.applySharedCommand(source,input,Object.freeze({...execution,verified:true}),opts);
 if(!same(source,snapshot)||!same(input,command)||!output||output.duplicate!==false)fail();
 const {receipt,snapshot:next}=output;
 if(!receipt||receipt.commandId!==command.id||receipt.appliedTick!==snapshot.tick||!['accepted','rejected'].includes(receipt.status))fail();
 const accepted=receipt.status==='accepted', rev=snapshot.commandRevision+(accepted?1:0);
 if(!whole(rev)||receipt.commandRevision!==rev||(accepted?Object.hasOwn(receipt,'errorCode'):!errors.has(receipt.errorCode)))fail();
 validateEnvelope(snapshot,next,snapshot.tick,rev);
 if(!accepted&&!same(next,snapshot))fail();
 if(accepted){
  const ns=command.type.startsWith('core/')?'core':command.type.startsWith('agriculture/')?'agriculture':null;
  if(!ns)fail();
  for(const k of Object.keys(snapshot.modules))if(k!==ns&&!same(snapshot.modules[k],next.modules[k]))fail();
 }
 return {snapshot:next,receipt};
}
export function advancePortableTick(snapshot){
 const source=structuredClone(snapshot),result=core.advanceTick(source,opts);
 if(!same(source,snapshot)||!result||result.systemError||!whole(snapshot.tick+1))fail();
 validateEnvelope(snapshot,result.snapshot,snapshot.tick+1,snapshot.commandRevision);
 return result.snapshot;
}
// MUST pass before any real deployment could be considered. Tests prove
// independent context and registration changes without authorizing state writes.
export function checkKernelReadiness(snapshot){
 const probe={manifest:{id:'probe',version:'0.2.0',apiVersion:'0.2',dependencies:{}},
 register(r){r.registerCommand('probe/context',{},(_o,_p,_s,ctx)=>{
 if(!Object.isFrozen(ctx)||ctx.actorId!=='ren'||ctx.appliedTick!==snapshot.tick||ctx.eventSequence!==123)throw Error('MISSING_CONTEXT');
 return {ok:false,errorCode:'NOT_READY'};});}};
 const command={id:'qualify-context',worldId:snapshot.worldId,actorId:'ren',type:'probe/context',payload:{}};
 const p=core.applySharedCommand(snapshot,command,Object.freeze({actorId:'ren',verified:true,appliedTick:snapshot.tick,eventSequence:123}),{modules:[ag.default,probe]});
 const contextPass=p.receipt?.errorCode==='NOT_READY';
 return Object.freeze({qualified:contextPass,contextPass,requiredModulePinned:true,productionAuthorized:false});
}
