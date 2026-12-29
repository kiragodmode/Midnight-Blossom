-- SOURCE ONLY. Apply only as the already-authorized Supabase migration/admin role on the approved stage project.
-- NO grants, policies, DDL, writes, reads outside exact session lookup on auth.*. If existing role lacks lock permission, HOLD.
BEGIN;
DO $preflight$
BEGIN
 IF to_regclass('auth.sessions') IS NULL OR to_regprocedure('auth.uid()') IS NULL THEN RAISE EXCEPTION 'HOLD_AUTH_METADATA_MISSING'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid='auth.sessions'::regclass AND NOT a.attisdropped AND ((a.attname IN ('id','user_id') AND a.atttypid='uuid'::regtype) OR (a.attname='not_after' AND a.atttypid='timestamptz'::regtype)))<>3 THEN RAISE EXCEPTION 'HOLD_AUTH_METADATA_TYPE_MISMATCH'; END IF;
 IF NOT has_schema_privilege(current_user,'auth','USAGE') OR NOT has_function_privilege(current_user,'auth.uid()','EXECUTE') OR
    NOT has_column_privilege(current_user,'auth.sessions','id','SELECT') OR NOT has_column_privilege(current_user,'auth.sessions','user_id','SELECT') OR NOT has_column_privilege(current_user,'auth.sessions','not_after','SELECT') OR
    NOT EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='auth.sessions'::regclass AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')) THEN
   RAISE EXCEPTION 'HOLD_EXISTING_ADMIN_CANNOT_LOCK_AUTH_SESSION';
 END IF;
END $preflight$;
-- Schema and function owned by this existing authorized role. Do not SET ROLE to runtime or grant runtime membership in admin.
CREATE SCHEMA mv_sf1_stage_private;
REVOKE ALL ON SCHEMA mv_sf1_stage_private FROM PUBLIC,anon,authenticated,service_role,mv_sf1_stage_runtime;
CREATE TABLE mv_sf1_stage_private.owner_allowlist(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), owner_id uuid NOT NULL UNIQUE);
REVOKE ALL ON mv_sf1_stage_private.owner_allowlist FROM PUBLIC,anon,authenticated,service_role,mv_sf1_stage_runtime;
CREATE FUNCTION mv_sf1_stage_private.lock_verified_session(p_owner uuid,p_session uuid,p_exp_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $guard$
DECLARE expires_at timestamptz; now_ms bigint; claims jsonb; claimed_exp_ms bigint;
BEGIN
  -- Verified JWT context is transaction-local database input set only by trusted backend.
  -- auth.uid() is not independent JWT verification in a direct pooled transaction.
  BEGIN
   IF p_owner IS NULL OR p_session IS NULL OR p_exp_ms IS NULL OR p_exp_ms<0 OR p_exp_ms>9007199254740991
     OR auth.uid() IS DISTINCT FROM p_owner
     OR pg_catalog.current_setting('mv_sf1_stage.owner_id',true) IS DISTINCT FROM p_owner::text
     OR NOT EXISTS (SELECT 1 FROM mv_sf1_stage_private.owner_allowlist a WHERE a.singleton AND a.owner_id=p_owner) THEN RETURN false; END IF;
   claims:=pg_catalog.current_setting('request.jwt.claims',true)::jsonb;
   IF claims->>'sub' IS DISTINCT FROM p_owner::text OR claims->>'session_id' IS DISTINCT FROM p_session::text OR claims->>'role' IS DISTINCT FROM 'authenticated' OR jsonb_typeof(claims->'exp') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
   -- exp comes from verified JWT seconds. Refuse fractional/overflow/negative or divergent expiry.
   IF (claims->>'exp') !~ '^(0|[1-9][0-9]{0,12})$' THEN RETURN false; END IF;
   claimed_exp_ms:=(claims->>'exp')::bigint*1000;
   IF claimed_exp_ms IS DISTINCT FROM p_exp_ms THEN RETURN false; END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
  END;
  -- Exact owner/session row ONLY. No data returned. Existing migration/admin role privileges; no privilege grants on auth.sessions.
  SELECT s.not_after INTO expires_at FROM auth.sessions s
  WHERE s.id=p_session AND s.user_id=p_owner FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  now_ms:=pg_catalog.floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint;
  RETURN now_ms<p_exp_ms AND (expires_at IS NULL OR expires_at>pg_catalog.clock_timestamp());
END;
$guard$;
REVOKE ALL ON FUNCTION mv_sf1_stage_private.lock_verified_session(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role,mv_sf1_stage_runtime;
GRANT USAGE ON SCHEMA mv_sf1_stage_private TO mv_sf1_stage_runtime;
GRANT EXECUTE ON FUNCTION mv_sf1_stage_private.lock_verified_session(uuid,uuid,bigint) TO mv_sf1_stage_runtime;
-- No allowlist row yet; no function admits anyone until separately private binding.
COMMIT;
