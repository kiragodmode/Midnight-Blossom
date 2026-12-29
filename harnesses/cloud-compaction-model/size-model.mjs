import fs from 'node:fs';import {createHash} from 'node:crypto';
import {digest,makeServer,stageMigration,activate,makeLocal,appendPurchase,appendTick,stageBatch,serverCommit,readReceipt,applyAck,planCompaction,compact,lookupTick} from './src/protocol-model.mjs';
const raw=fs.readFileSync(new URL('./fixtures/legacy-populated-v1.json',import.meta.url),'utf8'),snapshot=JSON.parse(fs.readFileSync(new URL('./fixtures/expected-migrated-v2.json',import.meta.url),'utf8'));
const owner='fixture-owner',worldId='agriculture',generation='generation1',sourceRevision=17;
const migration={generation,sourceRevision,sourceDigest:digest(JSON.parse(raw)),rawBackup:raw,rawBackupSha:createHash('sha256').update(raw).digest('hex'),snapshot};
const server=makeServer(owner,worldId,raw,17);stageMigration(server,owner,migration);server.barrierVerified=true;activate(server,owner,generation);
const local=makeLocal({owner,worldId,generation,streamId:'size-stream',snapshot,migration});appendPurchase(local,'buy1');for(let i=0;i<256;i++)appendTick(local,'size_tick_'+i);
const b=stageBatch(local,'size-batch',512),ack=serverCommit(server,owner,b.request);applyAck(local,ack,readReceipt(server,owner,b.request),1);
const bytes=x=>Buffer.byteLength(JSON.stringify(x)),measure=()=>{
 const m={};for(const k of ['pending','hotTicks','segments','tickIndex','ackProofs','commands'])m[k]=[...local[k]].reduce((n,e)=>n+bytes(e),0);
 m.total=Object.values(m).reduce((a,b)=>a+b,0);return m;
};
const before=measure(),p=planCompaction(local,256),r=compact(local,p),after=measure();
if(r.count!==256||local.hotTicks.size!==0||local.tickIndex.size!==256||local.pending.size!==2||!lookupTick(local,'size_tick_255'))throw Error('compacted size model invariant failure');
console.log(JSON.stringify({evidence:'PURE_MODEL_JSON_SIZE_ONLY, not actual adapter DB rows, native IDB/SQL or compression ratio',ticks:256,before,after,modelBytesReduced:before.total-after.total,modelPercentReduced:+((before.total-after.total)/before.total*100).toFixed(2),retainedTickIdentityCount:local.tickIndex.size,commandReceipts:local.commands.size,retainedNonTickPending:local.pending.size,limits:['Model map key/value JSON estimate; actual record key shapes/index/storage differ','Ack proof manifests and packed tick identity/index still grow linearly; no age eviction','Server operation identity and batch receipt retention separate; no native quota or performance claim']},null,2));
