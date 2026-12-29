from pathlib import Path
import re
s=Path('schema-proposal.sql').read_text(); h=Path('transaction-handler.md').read_text(); checks={
'private role schema': 'CREATE SCHEMA mv_sf1 AUTHORIZATION mv_sf1_owner' in s,
'no live public DDL': not re.search(r'(CREATE|ALTER|DROP|UPDATE|INSERT INTO|DELETE FROM)\s+public\.',s,re.I),
'role no-login no-bypass': s.count('NOLOGIN')==2 and s.count('NOBYPASSRLS')==2,
'all client grants revoked': 'PUBLIC,anon,authenticated,service_role,mv_sf1_runtime' in s,
'RLS enable force': all(x in s for x in ('ENABLE ROW LEVEL SECURITY','FORCE ROW LEVEL SECURITY')),
'no security definer': 'SECURITY DEFINER' not in s,
'gate staged by default': "DEFAULT 'staged'" in s,
'no runtime gate mutation': 'GRANT UPDATE(lock_marker) ON mv_sf1.world_gate' in s and 'GRANT UPDATE(gate_state' not in s,
'no runtime deletes': not re.search(r'GRANT\s+(?:ALL|DELETE)',s,re.I),
'no runtime backup grants': all('migration_backup' not in x for x in s.splitlines() if x.startswith('GRANT')),
'2 slots constrained': "CHECK(slot IN (0,1))" in s and "slot=0 AND actor_id='ren'" in s and "slot=1 AND actor_id='calla'" in s,
'session- and auth uniqueness': 'UNIQUE(owner_id,world_id,generation,play_session_id)' in s and 'UNIQUE(owner_id,world_id,generation,auth_session_id)' in s,
'identity composite FK': 'REFERENCES mv_sf1.play_session(owner_id,world_id,generation,play_session_id,auth_session_id)' in s,
'event and command uniqueness': 'PRIMARY KEY(owner_id,world_id,generation,event_sequence)' in s and 'UNIQUE(owner_id,world_id,generation,command_id)' in s,
'client-sequence uniqueness': 'UNIQUE(owner_id,world_id,generation,play_session_id,client_sequence)' in s,
'control dedupe': 'PRIMARY KEY(owner_id,world_id,generation,auth_session_id,request_id)' in s,
'checkpoint pointers': all(x in s for x in ('fk_latest_checkpoint','fk_previous_checkpoint')),
'monotonic server time metadata': 'last_server_time_ms' in s and 'clock_timestamp()' in h,
'atomic CAS and outcome': 'AND storage_revision=$oldStorage' in h and 'Never return committed or duplicate before DB commit acknowledged' in h,
'bounded catchup': 'at most 100 deterministic ticks' in h and '<=600 disconnected ticks' in h,
'receipt archives no runtime deletion': 'no age deletion' in h,
'v1 gate separate': 'Barrier separately approved' in h,
'no billing claim': 'actual available unknown' in h,
'owner GUC local': "set_config('mv_sf1.owner_id',$verifiedOwnerCanonicalUuid,true)" in h and 'current_setting' in s,
'owner scoped SELECT/UPDATE/INSERT': all(x in s for x in ('USING (%s)', 'WITH CHECK (%s)', 'owner_scope,owner_scope')) and 'runtime_read ON mv_sf1.%I FOR SELECT TO mv_sf1_runtime USING (true)' not in s,
'owner scoped lock': "USING(owner_id::text = nullif(current_setting('mv_sf1.owner_id',true),''))" in s,
'no runtime backup RLS': "IF t <> 'migration_backup'" in s,
'proof hash stored only': 'proof_hash mv_sf1.hash32 NOT NULL' in s and 'proof_hash)' not in '\n'.join(x for x in s.splitlines() if x.startswith('GRANT UPDATE')),
'proof header and denial': 'X-MiniVerse-Play-Proof' in h and 'before** reading any control results' in h,
'raw backup kinds': all(x in s for x in ('v1_raw','v2_snapshot_raw','v2_receipts_raw','source_raw bytea','source_hash mv_sf1.hash32')),
'contract pin': 'f7f83fea0b81af23217c3999a51cad3c11b957a5' in h,
}
for name,passed in checks.items(): print(('PASS' if passed else 'FAIL'),name)
print(f'{sum(checks.values())}/{len(checks)} STATIC text checks; NOT SQL parse/execution or security proof')
assert all(checks.values())
