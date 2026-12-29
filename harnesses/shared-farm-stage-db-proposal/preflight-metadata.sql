-- Read-only metadata only. No auth session row reads; root must verify selected staging project.
SELECT current_user AS migration_role,
  to_regclass('auth.sessions') IS NOT NULL AS auth_sessions_exists,
  to_regprocedure('auth.uid()') IS NOT NULL AS auth_uid_exists,
  to_regnamespace('mv_sf1_stage') IS NULL AS stage_schema_absent,
  to_regnamespace('mv_sf1_stage_private') IS NULL AS stage_private_absent;
-- Programmatic hold if any existing privilege is missing. SELECT FOR SHARE requires
-- UPDATE privilege on at least one column, already held by migration/admin role only.
-- No new privilege is granted to auth schema, table or functions by these templates.
SELECT has_schema_privilege(current_user,'auth','USAGE') AS auth_usage,
       has_function_privilege(current_user,'auth.uid()','EXECUTE') AS auth_uid_execute,
       has_column_privilege(current_user,'auth.sessions','id','SELECT') AS id_select,
       has_column_privilege(current_user,'auth.sessions','user_id','SELECT') AS user_select,
       has_column_privilege(current_user,'auth.sessions','not_after','SELECT') AS deadline_select,
       EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='auth.sessions'::regclass AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')) AS existing_row_lock_update_privilege,
       (SELECT relrowsecurity FROM pg_class WHERE oid='auth.sessions'::regclass) AS auth_rls_enabled;
SELECT attname,format_type(atttypid,atttypmod) AS data_type FROM pg_attribute WHERE attrelid='auth.sessions'::regclass AND attname IN ('id','user_id','not_after','created_at','refreshed_at') AND NOT attisdropped ORDER BY attname;
