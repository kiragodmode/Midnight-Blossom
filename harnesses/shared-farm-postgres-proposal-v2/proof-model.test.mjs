// Synthetic source-only transport-proof model. Not a real auth, JWT, TLS, browser or DB test.
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
const rows=new Map(), receipts=new Map();
const enc=x=>{const b=Buffer.from(x);const n=Buffer.alloc(4);n.writeUInt32BE(b.length);return Buffer.concat([n,b]);};
const decode=x=>{if(typeof x!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(x))throw Error('DENIED');const b=Buffer.from(x,'base64url');if(b.length!==32||b.toString('base64url')!==x)throw Error('DENIED');return b;};
const id=(a,w,g)=>JSON.stringify([a.owner,w,g,a.session]);
const hash=(a,w,g,play,proof)=>createHash('sha256').update(Buffer.concat(['mv-sf1-play-proof-v1',a.owner,w,g,a.session,play].map(enc).concat(enc(decode(proof))))).digest();
function open(a,w,g,request,proof){decode(proof);const scope=id(a,w,g);let row=rows.get(scope);if(row){if(!timingSafeEqual(row.hash,hash(a,w,g,row.play,proof)))throw Error('DENIED');}else{const play=randomUUID();row={play,hash:hash(a,w,g,play,proof)};rows.set(scope,row);}const key=JSON.stringify([scope,request]);if(!receipts.has(key))receipts.set(key,Object.freeze({playSessionId:row.play}));return receipts.get(key);}
function lookup(a,w,g,play,proof){const row=rows.get(id(a,w,g));if(!row||row.play!==play||!timingSafeEqual(row.hash,hash(a,w,g,play,proof)))throw Error('DENIED');return true;}
const A={owner:randomUUID(),session:randomUUID()},B={owner:A.owner,session:randomUUID()},C={owner:randomUUID(),session:A.session};const proof=randomBytes(32).toString('base64url'),other=randomBytes(32).toString('base64url');
const r=open(A,'farm','1','r1',proof);assert.strictEqual(open(A,'farm','1','r1',proof),r);assert.equal(rows.size,1);assert.equal(receipts.size,1);
assert.deepEqual(open(A,'farm','1','r2',proof),r);assert.equal(rows.size,1);
for(const p of [other,undefined,'invalid'])assert.throws(()=>open(A,'farm','1','r1',p));
assert.throws(()=>open(A,'farm','1','r3',other));assert.equal(receipts.size,2);assert.ok(lookup(A,'farm','1',r.playSessionId,proof));
assert.throws(()=>lookup(A,'farm','1',r.playSessionId,other));assert.throws(()=>lookup(B,'farm','1',r.playSessionId,proof));assert.throws(()=>lookup(C,'farm','1',r.playSessionId,proof));assert.throws(()=>lookup(A,'farm','2',r.playSessionId,proof));assert.throws(()=>lookup(A,'other','1',r.playSessionId,proof));
const r2=open(B,'farm','1','r1',other);assert.notEqual(r2.playSessionId,r.playSessionId);assert.ok(lookup(B,'farm','1',r2.playSessionId,other));
assert.ok(!JSON.stringify([...receipts]).includes(proof));assert.ok([...rows.values()].every(x=>Buffer.isBuffer(x.hash)&&x.hash.length===32));
console.log('PASS synthetic proof: exact retry, same-session new proof denied, missing/malformed denied, owner/auth/world/generation isolation, distinct authenticated sessions, no raw proof in receipts.');
