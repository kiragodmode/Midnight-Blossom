// Narrow, fail-closed evaluator of the four ratified REV7 schemas; not a
// general-purpose JSON Schema engine. No network, coercion or schema upgrades.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const PIN=Object.freeze({'shared-request':'3040f98f75d15d6b1e2bb6a9cf106d3e855259b62e949d4233fa01d5ecddb672','command-result':'1c14df1dcf6521a30c05118fe82f7852add8a395acdec558465f000b7947fcd0','control-result':'52bcf90f6f504b1d807c641b3ad87fe8fff6f989e1394e00f61527671dbfad8b','sync-result':'5ae3eef483cf5a52fd35d52f71e324b412603348522f84a5180a51980913ba86'});
const names=['shared-request','command-result','control-result','sync-result'];
const keys=new Set(['$schema','title','description','type','const','enum','required','properties','additionalProperties','minimum','maximum','multipleOf','pattern','minLength','maxLength','minItems','maxItems','prefixItems','items','oneOf','allOf','if','then','else','not']);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const eq=(x,y)=>x===y||(Array.isArray(x)&&Array.isArray(y)&&x.length===y.length&&x.every((v,i)=>eq(v,y[i])))||(obj(x)&&obj(y)&&Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.hasOwn(y,k)&&eq(x[k],y[k])));
const types={object:obj,array:Array.isArray,string:x=>typeof x==='string',integer:Number.isSafeInteger,number:x=>typeof x==='number'&&Number.isFinite(x),boolean:x=>typeof x==='boolean',null:x=>x===null};
function audit(s){
 if(typeof s==='boolean')return;
 if(!obj(s)||Object.keys(s).some(k=>!keys.has(k)))throw Error('SCHEMA_UNSUPPORTED');
 if(s.type!==undefined&&!([s.type].flat().every(x=>Object.hasOwn(types,x))))throw Error('SCHEMA_TYPE');
 if(s.pattern!==undefined)new RegExp(s.pattern,'u');
 for(const k of ['oneOf','allOf','prefixItems'])if(k in s)s[k].forEach(audit);
 for(const k of ['if','then','else','not','items','additionalProperties'])if(k in s)audit(s[k]);
 if(s.properties)Object.values(s.properties).forEach(audit);
}
function valid(s,x){
 if(typeof s==='boolean')return s;
 if(s.type!==undefined&&!([s.type].flat().some(t=>types[t](x))))return false;
 if('const'in s&&!eq(s.const,x)||s.enum&&!s.enum.some(v=>eq(v,x)))return false;
 if(s.allOf&&!s.allOf.every(t=>valid(t,x))||s.oneOf&&s.oneOf.filter(t=>valid(t,x)).length!==1||('not' in s)&&valid(s.not,x))return false;
 if('if' in s){const branch=valid(s.if,x)?s.then:s.else;if(branch!==undefined&&!valid(branch,x))return false;}
 if(typeof x==='number'&&(s.minimum!==undefined&&x<s.minimum||s.maximum!==undefined&&x>s.maximum||s.multipleOf!==undefined&&x%s.multipleOf!==0))return false;
 if(typeof x==='string'){const n=[...x].length;if(s.minLength!==undefined&&n<s.minLength||s.maxLength!==undefined&&n>s.maxLength||s.pattern!==undefined&&!new RegExp(s.pattern,'u').test(x))return false;}
 if(obj(x)){
  if(s.required&&!s.required.every(k=>Object.hasOwn(x,k)))return false;
  for(const [k,v] of Object.entries(x)){if(s.properties&&Object.hasOwn(s.properties,k)){if(!valid(s.properties[k],v))return false;}else if(s.additionalProperties!==undefined&&!valid(s.additionalProperties,v))return false;}
 }
 if(Array.isArray(x)){
  if(s.minItems!==undefined&&x.length<s.minItems||s.maxItems!==undefined&&x.length>s.maxItems)return false;
  const p=s.prefixItems??[];for(let i=0;i<x.length;i++){const t=i<p.length?p[i]:s.items;if(t!==undefined&&!valid(t,x[i]))return false;}
 }
 return true;
}
const schemas=Object.fromEntries(names.map(n=>{const b=fs.readFileSync(new URL('./fixtures/'+n+'.schema.json',import.meta.url));const hash=createHash('sha256').update(b).digest('hex');if(hash!==PIN[n])throw Error('SCHEMA_PIN_MISMATCH');const s=JSON.parse(b);audit(s);return [n,{schema:s,sha256:hash}]}));
export const schemaPins=Object.freeze(Object.fromEntries(names.map(n=>[n,schemas[n].sha256])));
export const validateSchema=(name,x)=>Object.hasOwn(schemas,name)&&valid(schemas[name].schema,x);
const DEC=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const kinds={'session/open':'opened','character/available':'available','character/claim':'claimed','character/heartbeat':'renewed','character/release':'released','character/resume':'resumed'};
export const validateRequest=x=>validateSchema('shared-request',x)&&['worldGeneration','leaseEpoch'].every(k=>!(k in x)||DEC(x[k]));
export function validateResponse(op,x,request){
 if(!obj(x)||!DEC(x.worldGeneration))return false;
 if(['fatal','retryable','conflict'].includes(x.kind)){
  return validateSchema('command-result',x)||(Object.hasOwn(kinds,op)&&x.kind==='conflict'&&validateSchema('control-result',x)&&(request.playSessionId===undefined||x.playSessionId===request.playSessionId));
 }
 if(request.worldGeneration!==undefined&&x.worldGeneration!==request.worldGeneration)return false;
 if(Object.hasOwn(kinds,op))return x.kind===kinds[op]&&validateSchema('control-result',x)&&(request.playSessionId===undefined||x.playSessionId===request.playSessionId)&&(x.slot===undefined||x.slot===request.slot)&&(x.leaseEpoch===undefined||DEC(x.leaseEpoch));
 if(op==='world/sync')return validateSchema('sync-result',x)&&x.playSessionId===request.playSessionId;
 if(op==='world/command'||op==='world/receipt'){
  return validateSchema('command-result',x)&&['committed','duplicate'].includes(x.kind)&&x.receipt.commandId===(request.command?.id??request.commandId);
 }
 return false;
}
