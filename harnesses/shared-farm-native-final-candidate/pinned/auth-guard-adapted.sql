-- DISPOSABLE SYNTHETIC AUTH TABLE ONLY. Never apply to production.
BEGIN;
CREATE ROLE mv_fixture_auth_owner NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
CREATE SCHEMA mv_fixture_auth AUTHORIZATION mv_fixture_auth_owner;
CREATE SCHEMA mv_fixture_private AUTHORIZATION mv_fixture_auth_owner;
SET LOCAL ROLE mv_fixture_auth_owner;
CREATE TABLE mv_fixture_auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,not_after timestamptz);
CREATE TABLE mv_fixture_private.owner_allowlist(owner_id uuid PRIMARY KEY);
INSERT INTO mv_fixture_private.owner_allowlist VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO mv_fixture_auth.sessions(id,user_id,not_after) VALUES
('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000015','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000016','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000017','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000018','00000000-0000-4000-8000-000000000001',NULL),
('00000000-0000-4000-8000-000000000019','00000000-0000-4000-8000-000000000001',NULL);
CREATE FUNCTION mv_fixture_private.lock_verified_session(p_owner uuid,p_session uuid,p_exp_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $guard$
DECLARE expires_at timestamptz; now_ms bigint;
BEGIN
  IF p_owner IS NULL OR p_session IS NULL OR p_exp_ms IS NULL OR p_exp_ms<0
     OR pg_catalog.current_setting('mv_sf1.owner_id',true) IS DISTINCT FROM p_owner::text
     OR NOT EXISTS (SELECT 1 FROM mv_fixture_private.owner_allowlist a WHERE a.owner_id=p_owner) THEN RETURN false; END IF;
  SELECT s.not_after INTO expires_at FROM mv_fixture_auth.sessions s
  WHERE s.id=p_session AND s.user_id=p_owner FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  now_ms:=pg_catalog.floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint;
  RETURN now_ms<p_exp_ms AND (expires_at IS NULL OR expires_at>pg_catalog.clock_timestamp());
END;
$guard$;
REVOKE ALL ON FUNCTION mv_fixture_private.lock_verified_session(uuid,uuid,bigint) FROM PUBLIC;
GRANT USAGE ON SCHEMA mv_fixture_private TO fixture_runtime;
GRANT EXECUTE ON FUNCTION mv_fixture_private.lock_verified_session(uuid,uuid,bigint) TO fixture_runtime;
RESET ROLE;
-- Synthetic test revoker only; not runtime. Grant exact fixture deletion predicate columns.
CREATE ROLE fixture_revoker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA mv_fixture_auth TO fixture_revoker;
GRANT SELECT(id) ON mv_fixture_auth.sessions TO fixture_revoker;
GRANT DELETE ON mv_fixture_auth.sessions TO fixture_revoker;
COMMIT;
