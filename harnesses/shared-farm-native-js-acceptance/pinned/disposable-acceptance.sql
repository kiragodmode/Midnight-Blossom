-- NOT RUN: no local PG binary. Disposable DB ONLY; assumes schema-proposal.sql and dummy Supabase roles.
-- psql -X -v ON_ERROR_STOP=1 -d disposable_db -f disposable-acceptance.sql
-- Test data deliberately synthetic. All fixture rows roll back; schema remains disposable.
BEGIN;
SET LOCAL ROLE mv_sf1_owner;
INSERT INTO mv_sf1.world_gate(owner_id,world_id) VALUES ('00000000-0000-4000-8000-000000000001','fixture'),('00000000-0000-4000-8000-000000000004','fixture');
INSERT INTO mv_sf1.generation(owner_id,world_id,generation,state,state_hash,current_tick,command_revision,event_sequence,storage_revision,anchor_tick,anchor_server_time_ms,running,active_until_ms,last_server_time_ms)
VALUES ('00000000-0000-4000-8000-000000000001','fixture',1,'{}',decode(repeat('00',32),'hex'),0,0,0,0,0,0,false,0,0),
 ('00000000-0000-4000-8000-000000000004','fixture',1,'{}',decode(repeat('00',32),'hex'),0,0,0,0,0,0,false,0,0);
INSERT INTO mv_sf1.character_slot(owner_id,world_id,generation,slot,actor_id) VALUES
 ('00000000-0000-4000-8000-000000000001','fixture',1,0,'ren'),
 ('00000000-0000-4000-8000-000000000001','fixture',1,1,'calla');
UPDATE mv_sf1.world_gate SET gate_state='active',active_generation=1 WHERE world_id='fixture';
RESET ROLE;
SET LOCAL ROLE mv_sf1_runtime;
DO $test$ DECLARE oid uuid:='00000000-0000-4000-8000-000000000001'; ps uuid:='00000000-0000-4000-8000-000000000002'; au uuid:='00000000-0000-4000-8000-000000000003'; BEGIN
 IF EXISTS (SELECT 1 FROM mv_sf1.world_gate) THEN RAISE EXCEPTION 'unset owner leaked'; END IF;
 PERFORM set_config('mv_sf1.owner_id',oid::text,true);
 IF (SELECT count(*) FROM mv_sf1.world_gate)<>1 THEN RAISE EXCEPTION 'wrong owner read'; END IF;
 IF EXISTS(SELECT 1 FROM mv_sf1.world_gate WHERE owner_id<>oid FOR UPDATE) THEN RAISE EXCEPTION 'cross owner locked'; END IF;
 UPDATE mv_sf1.world_gate SET lock_marker=false WHERE owner_id<>oid; IF FOUND THEN RAISE EXCEPTION 'cross owner updated'; END IF;
 PERFORM 1 FROM mv_sf1.world_gate WHERE owner_id=oid AND world_id='fixture' FOR UPDATE;
 INSERT INTO mv_sf1.play_session(owner_id,world_id,generation,play_session_id,auth_session_id,proof_hash,created_ms) VALUES (oid,'fixture',1,ps,au,decode(repeat('01',32),'hex'),0);
 BEGIN
  INSERT INTO mv_sf1.play_session(owner_id,world_id,generation,play_session_id,auth_session_id,proof_hash,created_ms) VALUES ('00000000-0000-4000-8000-000000000004','fixture',1,ps,au,decode(repeat('01',32),'hex'),0);
  RAISE EXCEPTION 'cross owner insert accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE mv_sf1.character_slot SET play_session_id=ps,auth_session_id=au,expires_ms=30000,lease_epoch=1 WHERE owner_id=oid AND world_id='fixture' AND generation=1 AND slot=0;
 BEGIN
  UPDATE mv_sf1.character_slot SET play_session_id=ps,auth_session_id=au,expires_ms=30000,lease_epoch=1 WHERE owner_id=oid AND world_id='fixture' AND generation=1 AND slot=1;
  RAISE EXCEPTION 'same-session second slot accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  UPDATE mv_sf1.world_gate SET gate_state='held' WHERE owner_id=oid AND world_id='fixture';
  RAISE EXCEPTION 'runtime gate mutation accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  DELETE FROM mv_sf1.character_slot WHERE owner_id=oid AND world_id='fixture';
  RAISE EXCEPTION 'runtime delete accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM mv_sf1.migration_backup WHERE owner_id=oid;
  RAISE EXCEPTION 'runtime legacy backup read accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM mv_sf1.character_slot WHERE owner_id=oid AND world_id='fixture' AND play_session_id=ps)<>1 THEN RAISE EXCEPTION 'slot invariant failed'; END IF;
 PERFORM set_config('mv_sf1.owner_id','00000000-0000-4000-8000-000000000004',true);
 IF (SELECT count(*) FROM mv_sf1.world_gate)<>1 OR EXISTS(SELECT 1 FROM mv_sf1.world_gate WHERE owner_id=oid) THEN RAISE EXCEPTION 'owner B leaked A'; END IF;
END $test$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
 BEGIN
  PERFORM 1 FROM mv_sf1.world_gate;
  RAISE EXCEPTION 'authenticated role direct read accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
ROLLBACK;
-- Same physical psql connection: transaction-local owner must clear after rollback.
BEGIN; SET LOCAL ROLE mv_sf1_runtime;
DO $test$ BEGIN
 IF nullif(current_setting('mv_sf1.owner_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'owner leaked after rollback'; END IF;
 PERFORM set_config('mv_sf1.owner_id','00000000-0000-4000-8000-000000000004',true);
END $test$; COMMIT;
BEGIN; SET LOCAL ROLE mv_sf1_runtime;
DO $test$ BEGIN
 IF nullif(current_setting('mv_sf1.owner_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'owner leaked after commit'; END IF;
END $test$; ROLLBACK;
