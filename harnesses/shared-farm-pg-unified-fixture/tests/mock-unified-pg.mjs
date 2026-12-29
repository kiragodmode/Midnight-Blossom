// Synthetic transaction/pool implementation, SQL labels mapped to exact fixture effects.
// No SQL engine, real connection, native concurrency, auth or DB proof.
const copy=structuredClone;
const asResult=(rows=[],rowCount=rows.length)=>({rows:copy(rows),rowCount});
const failure=code=>Object.assign(Error('synthetic'),{code});
export class MockUnifiedPool{
 constructor(state){this.synthetic=true;this.state=copy(state);this.calls=[];this.releases=[];this.connected=0;this.failAt=null;this.failCode='40001';this.zeroAt=null;this.lostAck=false;this.failRollback=false;this.clock=1000;this.active=false;}
 async connect(){if(this.active)throw failure('MOCK_NOT_CONCURRENT');this.active=true;this.connected++;let tx=null,owner=null,begun=false;const pool=this;return {
  async query(sql,args=[]){const label=sql.match(/\/\* (\w+) \*\//)?.[1]||sql;pool.calls.push({label,args:copy(args)});
   if(label===pool.failAt){pool.failAt=null;throw failure(pool.failCode);}
   if(label===pool.zeroAt){pool.zeroAt=null;return asResult([],0);}
   if(sql==='BEGIN'){begun=true;tx=copy(pool.state);return asResult();}
   if(sql==='ROLLBACK'){if(pool.failRollback)throw failure('08006');begun=false;tx=null;owner=null;return asResult();}
   if(sql==='COMMIT'){if(!begun)throw Error('NO_TX');pool.state=copy(tx);begun=false;tx=null;owner=null;if(pool.lostAck){pool.lostAck=false;throw failure('08006');}return asResult();}
   if(!begun)throw Error('NO_TX');if(sql.includes('set_config')){owner=args[0];return asResult([{set_config:owner}]);}if(sql.startsWith('SET LOCAL'))return asResult();
   if(label==='authoritative_clock'||label==='control_clock')return asResult([{now_ms:String(pool.clock)}]);
   if(args[0]!==owner)throw Error('OWNER_GUC_MISMATCH');
   const ns=(a)=>a[0]===tx.owner&&a[1]===tx.world&&a[2]===tx.gen;
   if(label==='session_hint'||label==='control_session_hint'){const s=tx.sessions.find(s=>s.play_session_id===args[2]&&s.auth_session_id===args[3]);return asResult(args[0]===tx.owner&&args[1]===tx.gen&&s?[{world_id:tx.world}]:[]);}
   if(label==='lock_gate'||label==='control_lock_gate')return asResult(args[0]===tx.owner&&args[1]===tx.world?[tx.gate]:[]);
   if(label==='lock_generation'||label==='control_lock_generation')return asResult(ns(args)?[tx.row]:[]);
   if(label==='lock_slots'||label==='control_lock_slots')return asResult(ns(args)?tx.slots:[]);
   if(label==='lock_session')return asResult(ns(args)?tx.sessions.filter(s=>s.play_session_id===args[3]&&s.auth_session_id===args[4]):[]);
   if(label==='control_lock_session')return asResult(ns(args)?tx.sessions.filter(s=>s.auth_session_id===args[3]):[]);
   if(label==='control_receipt_lookup')return asResult(ns(args)?tx.receipts.filter(x=>x.auth_session_id===args[3]&&x.request_id===args[4]):[]);
   if(label==='control_session_insert'){if(!ns(args)||tx.sessions.some(s=>s.auth_session_id===args[4]||s.play_session_id===args[3]))throw failure('23505');tx.sessions.push({play_session_id:args[3],auth_session_id:args[4],proof_sha:args[5],created_ms:args[6],last_client_sequence:'0'});return asResult([],1);}
   if(label==='control_receipt_insert'){if(!ns(args)||tx.receipts.some(x=>x.auth_session_id===args[3]&&x.request_id===args[5]))throw failure('23505');tx.receipts.push({auth_session_id:args[3],play_session_id:args[4],request_id:args[5],fingerprint_sha:args[6],op:args[7],result:JSON.parse(args[8])});return asResult([],1);}
   if(label==='control_slot_cas'){const s=tx.slots.find(x=>x.slot===args[3]&&String(x.lease_epoch)===args[8]&&x.play_session_id===args[9]&&x.auth_session_id===args[10]&&String(x.expires_ms)===String(args[11]));if(!ns(args)||!s)return asResult([],0);
    if(args[5]!==null&&tx.slots.some(x=>x.slot!==s.slot&&(x.play_session_id===args[5]||x.auth_session_id===args[6])))throw failure('23505');Object.assign(s,{lease_epoch:args[4],play_session_id:args[5],auth_session_id:args[6],expires_ms:args[7]===null?null:String(args[7])});return asResult([],1);}
   if(label==='control_watermark_cas'){if(!ns(args)||Number(tx.row.storage_revision)!==args[4]||Number(tx.row.last_server_time_ms)!==args[5])return asResult([],0);tx.row.last_server_time_ms=String(args[3]);return asResult([],1);}
   if(label==='control_world_cas'){if(!ns(args)||Number(tx.row.storage_revision)!==args[14])return asResult([],0);Object.assign(tx.row,{state:JSON.parse(args[3]),state_sha:args[4],current_tick:String(args[5]),command_revision:String(args[6]),event_sequence:String(args[7]),storage_revision:String(args[8]),anchor_tick:String(args[9]),anchor_server_time_ms:String(args[10]),running:args[11],active_until_ms:String(args[12]),last_server_time_ms:String(args[13])});return asResult([],1);}
   if(label==='receipt_lookup')return asResult(ns(args)?tx.events.filter(e=>e.command_id===args[3]):[]);
   if(label==='event_insert'){if(!ns(args)||tx.events.some(e=>e.command_id===args[4]))throw failure('23505');tx.events.push({event_sequence:args[3],command_id:args[4],fingerprint_sha:args[5],play_session_id:args[6],auth_session_id:args[7],client_sequence:args[8],actor_id:args[9],applied_tick:args[10],command_revision:args[11],storage_revision:args[12],command:JSON.parse(args[13]),exact_result:JSON.parse(args[14])});return asResult([],1);}
   if(label==='session_cas'){const s=tx.sessions.find(s=>s.play_session_id===args[3]&&s.auth_session_id===args[4]&&Number(s.last_client_sequence)===args[6]);if(!ns(args)||!s)return asResult([],0);s.last_client_sequence=String(args[5]);return asResult([],1);}
   if(label==='sync_events')return asResult(ns(args)?tx.events.filter(e=>Number(e.event_sequence)>args[3]).sort((a,b)=>a.event_sequence-b.event_sequence).slice(0,1000):[]);
   if(label==='sync_world_cas'){if(!ns(args)||Number(tx.row.storage_revision)!==args[12])return asResult([],0);Object.assign(tx.row,{state:JSON.parse(args[3]),state_sha:args[4],current_tick:String(args[5]),storage_revision:String(args[6]),anchor_tick:String(args[7]),anchor_server_time_ms:String(args[8]),running:args[9],active_until_ms:String(args[10]),last_server_time_ms:String(args[11])});return asResult([],1);}
   if(label==='world_cas'){if(!ns(args)||Number(tx.row.storage_revision)!==args[12])return asResult([],0);Object.assign(tx.row,{state:JSON.parse(args[3]),state_sha:args[4],current_tick:String(args[5]),command_revision:String(args[6]),event_sequence:String(args[7]),storage_revision:String(args[8]),anchor_tick:String(args[9]),anchor_server_time_ms:String(args[10]),last_server_time_ms:String(args[11])});return asResult([],1);}
   throw Error('UNEXPECTED_SQL '+label);
  },release(error){pool.releases.push(!!error);pool.active=false;}
 };}
}
