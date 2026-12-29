#!/usr/bin/env python3
"""Generate synthetic held stage seed template. Owner bound privately through psql -v stage_owner (UUID)."""
import json, hashlib, pathlib
p=pathlib.Path(__file__).parent
state=json.loads((p/'expected-core2.json').read_text());state['worldId']='miniverse-stage';assert state['commandRevision']==0 and state['storageRevision']==0
raw=json.dumps(state,sort_keys=True,separators=(',',':'),ensure_ascii=False);digest=hashlib.sha256(raw.encode()).hexdigest();quote=lambda x:"'"+x.replace("'","''")+"'"
print(r'''-- SOURCE ONLY. Synthetic stage game seed; no production data or legacy migration.
-- psql pass privately supplied stage_owner UUID; never store concrete real owner ID in repository.
\if :{?stage_owner}
\else
\echo HOLD_MISSING_PRIVATE_STAGE_OWNER
\quit 2
\endif
BEGIN;
SELECT set_config('mv_sf1_stage.seed_owner', :'stage_owner',true);
-- Existing authorized admin owns private allowlist. Exactly one row.
INSERT INTO mv_sf1_stage_private.owner_allowlist(singleton,owner_id) VALUES (true,current_setting('mv_sf1_stage.seed_owner')::uuid);
SET LOCAL ROLE mv_sf1_stage_owner;
INSERT INTO mv_sf1_stage.world_gate(owner_id,world_id,gate_state) VALUES (current_setting('mv_sf1_stage.seed_owner')::uuid,'miniverse-stage','held');''')
print(f"""WITH t AS (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint n)
INSERT INTO mv_sf1_stage.generation(owner_id,world_id,generation,state,state_hash,current_tick,command_revision,event_sequence,storage_revision,anchor_tick,anchor_server_time_ms,running,active_until_ms,last_server_time_ms)
SELECT current_setting('mv_sf1_stage.seed_owner')::uuid,'miniverse-stage',1,{quote(raw)}::jsonb,decode('{digest}','hex'),{state['tick']},0,0,0,{state['tick']},n,false,n,n FROM t;
INSERT INTO mv_sf1_stage.character_slot(owner_id,world_id,generation,slot,actor_id) VALUES
(current_setting('mv_sf1_stage.seed_owner')::uuid,'miniverse-stage',1,0,'ren'),(current_setting('mv_sf1_stage.seed_owner')::uuid,'miniverse-stage',1,1,'calla');
UPDATE mv_sf1_stage.world_gate SET active_generation=1 WHERE owner_id=current_setting('mv_sf1_stage.seed_owner')::uuid AND world_id='miniverse-stage';
-- Remains held. Activation is separately approved after actual role/proof/native acceptance.
COMMIT;""")
