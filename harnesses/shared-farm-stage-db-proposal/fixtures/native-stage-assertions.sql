-- Disposable fixture only. Stage schema, guard, held seed already installed.
BEGIN;
SET LOCAL ROLE mv_sf1_stage_runtime;
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; other uuid:='00000000-0000-4000-8000-000000000005'; exp_s bigint:=floor(extract(epoch from clock_timestamp()))::bigint+600;
BEGIN
 IF mv_sf1_stage_private.lock_verified_session(a,b,exp_s*1000) THEN RAISE EXCEPTION 'missing context admitted'; END IF;
 PERFORM set_config('mv_sf1_stage.owner_id',a::text,true);
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',b,'role','authenticated','exp',exp_s)::text,true);
 IF NOT mv_sf1_stage_private.lock_verified_session(a,b,exp_s*1000) THEN RAISE EXCEPTION 'exact verified context rejected'; END IF;
 IF mv_sf1_stage_private.lock_verified_session(a,b,(exp_s+1)*1000) THEN RAISE EXCEPTION 'expiry substitution admitted'; END IF;
 IF mv_sf1_stage_private.lock_verified_session(a,'00000000-0000-4000-8000-000000000003',exp_s*1000) THEN RAISE EXCEPTION 'session substitution admitted'; END IF;
 PERFORM set_config('request.jwt.claim.sub',other::text,true);
 IF mv_sf1_stage_private.lock_verified_session(a,b,exp_s*1000) THEN RAISE EXCEPTION 'auth.uid mismatch admitted'; END IF;
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id','00000000-0000-4000-8000-000000000006','role','authenticated','exp',exp_s)::text,true);
 IF mv_sf1_stage_private.lock_verified_session(a,'00000000-0000-4000-8000-000000000006',exp_s*1000) THEN RAISE EXCEPTION 'expired not_after admitted'; END IF;
 PERFORM set_config('request.jwt.claims','invalid json',true);
 IF mv_sf1_stage_private.lock_verified_session(a,b,exp_s*1000) THEN RAISE EXCEPTION 'malformed claims admitted'; END IF;
 BEGIN PERFORM 1 FROM auth.sessions; RAISE EXCEPTION 'runtime auth row direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM mv_sf1_stage_private.owner_allowlist; RAISE EXCEPTION 'runtime allowlist direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM mv_sf1_stage.world_gate WHERE world_id='miniverse-stage' AND gate_state='held' AND active_generation=1)<>1 THEN RAISE EXCEPTION 'held seed missing'; END IF;
 BEGIN UPDATE mv_sf1_stage.world_gate SET gate_state='active'; RAISE EXCEPTION 'runtime activated gate'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
COMMIT;
BEGIN; SET LOCAL ROLE mv_sf1_stage_runtime;
DO $test$ BEGIN
 IF nullif(current_setting('mv_sf1_stage.owner_id',true),'') IS NOT NULL OR nullif(current_setting('request.jwt.claim.sub',true),'') IS NOT NULL OR nullif(current_setting('request.jwt.claims',true),'') IS NOT NULL THEN RAISE EXCEPTION 'transaction context leaked'; END IF;
 IF EXISTS(SELECT 1 FROM mv_sf1_stage.world_gate) THEN RAISE EXCEPTION 'unset runtime context leaked stage'; END IF;
END $test$;
ROLLBACK;
-- Synthetic revoke after prior commit, then exact same context denied; other session still allowed.
DELETE FROM auth.sessions WHERE id='00000000-0000-4000-8000-000000000002';
BEGIN; SET LOCAL ROLE mv_sf1_stage_runtime;
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; c uuid:='00000000-0000-4000-8000-000000000003'; exp_s bigint:=floor(extract(epoch from clock_timestamp()))::bigint+600;
BEGIN
 PERFORM set_config('mv_sf1_stage.owner_id',a::text,true);PERFORM set_config('request.jwt.claim.sub',a::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',b,'role','authenticated','exp',exp_s)::text,true);
 IF mv_sf1_stage_private.lock_verified_session(a,b,exp_s*1000) THEN RAISE EXCEPTION 'deleted session admitted'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',c,'role','authenticated','exp',exp_s)::text,true);
 IF NOT mv_sf1_stage_private.lock_verified_session(a,c,exp_s*1000) THEN RAISE EXCEPTION 'other session denied'; END IF;
END $test$;
ROLLBACK;
