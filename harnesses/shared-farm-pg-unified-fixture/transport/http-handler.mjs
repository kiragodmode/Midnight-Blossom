import {validateRequest,validateResponse} from './pinned-wire-validation.mjs';
// Portable Fetch API handler, source only; no server/port/credential configuration.
// All transactions are supplied by trusted gated server factories, never by user input.
const route=new Map([['session/open','control'],['character/available','control'],['character/claim','control'],['character/heartbeat','control'],['character/release','control'],['character/resume','control'],['world/command','command'],['world/receipt','command'],['world/sync','sync']]);
const MAX_BYTES=16384,PROOF=/^[A-Za-z0-9_-]{43}$/,TOKEN=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const DEC=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const ALLOWED_HEADERS=new Set(['authorization','content-type','x-miniverse-play-proof']);
const transportError=(kind,code,g='0')=>({kind,protocolVersion:1,worldGeneration:DEC(g)?g:'0',code});
async function boundedJson(req){
 const length=req.headers.get('content-length');
 if(length!==null&&(!/^(0|[1-9][0-9]*)$/.test(length)||Number(length)>MAX_BYTES))throw Error('SIZE');
 if(!req.body)throw Error('EMPTY');
 const read=req.body.getReader(),chunks=[];let total=0;
 try{while(true){const {value,done}=await read.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await read.cancel();throw Error('SIZE')}chunks.push(value);}}finally{read.releaseLock()}
 const b=new Uint8Array(total);let off=0;for(const c of chunks){b.set(c,off);off+=c.length;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
}
export function createSharedFarmHttpHandler({allowedOrigin,services,qualification}){
 if(typeof allowedOrigin!=='string'||new URL(allowedOrigin).protocol!=='https:'||new URL(allowedOrigin).origin!==allowedOrigin||
    typeof qualification!=='function'||!services||!['control','command','sync'].every(k=>typeof services[k]?.handle==='function'))throw Error('HTTP_NOT_CONFIGURED');
 return async function handle(req){
  // Do not log headers, proofs or payloads. No redirect, no credentials/cookies.
  const origin=req.headers.get('origin'),cors=origin===allowedOrigin?{'Access-Control-Allow-Origin':allowedOrigin,'Vary':'Origin'}:{'Vary':'Origin'};
  const headers={...cors,'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'};
  const json=(status,data)=>new Response(JSON.stringify(data),{status,headers});
  if(origin!==allowedOrigin)return json(403,transportError('fatal','UNAUTHORIZED'));
  const url=new URL(req.url);if(url.pathname!=='/shared-farm'||url.search||url.protocol!=='https:')return json(404,transportError('fatal','INVALID_PAYLOAD'));
  if(req.method==='OPTIONS'){
   const asked=(req.headers.get('access-control-request-headers')??'').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
   if(req.headers.get('access-control-request-method')!=='POST'||asked.some(h=>!ALLOWED_HEADERS.has(h)))return json(403,transportError('fatal','UNAUTHORIZED'));
   return new Response(null,{status:204,headers:{...cors,'Cache-Control':'no-store','Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type, X-MiniVerse-Play-Proof','Access-Control-Max-Age':'60'}});
  }
  if(req.method!=='POST')return json(405,transportError('fatal','INVALID_PAYLOAD'));
  if((req.headers.get('content-type')??'').toLowerCase().split(';')[0].trim()!=='application/json')return json(415,transportError('fatal','INVALID_PAYLOAD'));
  let data;try{data=await boundedJson(req);if(!data||typeof data!=='object'||Array.isArray(data)||!route.has(data.op)||data.protocolVersion!==1||!validateRequest(data))throw Error('REQUEST');}catch{return json(400,transportError('fatal','INVALID_PAYLOAD'))}
  const g=data.worldGeneration;
  // External runtime gate must be read-only qualified, never body/header flags.
  try{if(qualification()!==true)return json(503,transportError('fatal','WORLD_HELD',g))}catch{return json(503,transportError('fatal','WORLD_HELD',g))}
  const header=req.headers.get('authorization'),proof=req.headers.get('x-miniverse-play-proof');
  if(typeof header!=='string'||header.length>16400||!header.startsWith('Bearer ')||!TOKEN.test(header.slice(7))||!PROOF.test(proof??''))return json(401,transportError('fatal','UNAUTHORIZED',g));
  // Successful application protocol receipts and typed conflicts retain their
  // strict wire shape, independently of HTTP status. Unknown transport results
  // never become committed receipts.
  let result;try{result=await services[route.get(data.op)].handle({bearer:header.slice(7),proof,request:data})}catch{return json(503,transportError('retryable','TEMPORARY_UNAVAILABLE',g))}
  if(!validateResponse(data.op,result,data))return json(503,transportError('retryable','TEMPORARY_UNAVAILABLE',g));
  return json(200,result);
 }
}
