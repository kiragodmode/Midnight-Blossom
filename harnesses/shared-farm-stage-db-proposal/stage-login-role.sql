-- Dedicated backend login is initially NOLOGIN. No password or secret in source.
-- Only authorized stage admin can provision credentials later via private approved access path.
BEGIN;
CREATE ROLE mv_sf1_stage_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
GRANT mv_sf1_stage_runtime TO mv_sf1_stage_login;
COMMIT;
-- Separate approved secure operation: privately set strong password using secure admin console/psql \password,
-- store only in dedicated Edge secret, then ALTER ROLE mv_sf1_stage_login LOGIN. Never paste password into SQL source/log.
-- Verify no other inherited role, no auth schema table access, no admin/service_role membership, TLS and transaction pooling.
