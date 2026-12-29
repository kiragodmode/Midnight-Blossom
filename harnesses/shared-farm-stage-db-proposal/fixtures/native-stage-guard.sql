-- Disposable synthetic auth table only. NEVER apply to Supabase or any existing DB.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,not_after timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),refreshed_at timestamptz);
-- Fixed fixture identities only. Existing admin owns this fake table (native proof, not Supabase RLS).
INSERT INTO auth.sessions(id,user_id,not_after) VALUES
 ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',NULL),
 ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001',NULL),
 ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005',NULL),
 ('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001',clock_timestamp()-interval '1 second');
