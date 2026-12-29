-- SOURCE PROPOSAL ONLY. Review exact project grants and migration before execution. No live game or save tables.
-- SOURCE PROPOSAL ONLY. Never execute against a live database without reviewed gates.
-- PG17. Run first on disposable isolated PostgreSQL. Role provisioning and v1 gate separate.
BEGIN;
CREATE ROLE mv_sf1_stage_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE mv_sf1_stage_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA mv_sf1_stage AUTHORIZATION mv_sf1_stage_owner;
REVOKE ALL ON SCHEMA mv_sf1_stage FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA mv_sf1_stage TO mv_sf1_stage_runtime;
SET LOCAL ROLE mv_sf1_stage_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA mv_sf1_stage REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA mv_sf1_stage REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE DOMAIN mv_sf1_stage.opaque_id AS text CHECK (VALUE ~ '^[A-Za-z0-9_-]{1,64}$');
CREATE DOMAIN mv_sf1_stage.safe_counter AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);
CREATE DOMAIN mv_sf1_stage.generation_number AS bigint CHECK (VALUE >= 0);
CREATE DOMAIN mv_sf1_stage.hash32 AS bytea CHECK (octet_length(VALUE)=32);
CREATE TABLE mv_sf1_stage.world_gate (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL,
 active_generation mv_sf1_stage.generation_number,
 gate_state text NOT NULL DEFAULT 'staged' CHECK (gate_state IN ('staged','active','held')),
 lock_marker boolean NOT NULL DEFAULT false CHECK (lock_marker=false),
 PRIMARY KEY(owner_id,world_id),
 CHECK ((gate_state='active' AND active_generation IS NOT NULL) OR gate_state<>'active')
);
CREATE TABLE mv_sf1_stage.generation (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 protocol_version smallint NOT NULL DEFAULT 1 CHECK (protocol_version=1),
 simulation_version smallint NOT NULL DEFAULT 1 CHECK(simulation_version=1),
 state jsonb NOT NULL CHECK (jsonb_typeof(state)='object' AND pg_column_size(state)<=262144),
 state_hash mv_sf1_stage.hash32 NOT NULL,
 current_tick mv_sf1_stage.safe_counter NOT NULL, command_revision mv_sf1_stage.safe_counter NOT NULL,
 event_sequence mv_sf1_stage.safe_counter NOT NULL, storage_revision mv_sf1_stage.safe_counter NOT NULL,
 anchor_tick mv_sf1_stage.safe_counter NOT NULL, anchor_server_time_ms mv_sf1_stage.safe_counter NOT NULL,
 running boolean NOT NULL, active_until_ms mv_sf1_stage.safe_counter NOT NULL,
 last_server_time_ms mv_sf1_stage.safe_counter NOT NULL,
 latest_checkpoint_revision mv_sf1_stage.safe_counter, previous_checkpoint_revision mv_sf1_stage.safe_counter,
 PRIMARY KEY(owner_id,world_id,generation),
 FOREIGN KEY(owner_id,world_id) REFERENCES mv_sf1_stage.world_gate(owner_id,world_id),
 CHECK(anchor_tick<=current_tick), CHECK(anchor_server_time_ms<=last_server_time_ms), CHECK(command_revision<=event_sequence),
 CHECK(previous_checkpoint_revision IS NULL OR (latest_checkpoint_revision IS NOT NULL AND previous_checkpoint_revision<latest_checkpoint_revision)),
 CHECK(latest_checkpoint_revision IS NULL OR latest_checkpoint_revision<=storage_revision)
);
ALTER TABLE mv_sf1_stage.world_gate ADD CONSTRAINT fk_active_generation FOREIGN KEY(owner_id,world_id,active_generation) REFERENCES mv_sf1_stage.generation(owner_id,world_id,generation) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE mv_sf1_stage.play_session (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 play_session_id uuid NOT NULL, auth_session_id uuid NOT NULL,
 proof_hash mv_sf1_stage.hash32 NOT NULL, -- SHA-256 of domain-separated high-entropy secret proof; raw never stored
 created_ms mv_sf1_stage.safe_counter NOT NULL, last_client_sequence mv_sf1_stage.safe_counter NOT NULL DEFAULT 0,
 PRIMARY KEY(owner_id,world_id,generation,play_session_id),
 UNIQUE(owner_id,world_id,generation,auth_session_id),
 UNIQUE(owner_id,world_id,generation,play_session_id,auth_session_id),
 FOREIGN KEY(owner_id,world_id,generation) REFERENCES mv_sf1_stage.generation(owner_id,world_id,generation)
);
CREATE TABLE mv_sf1_stage.character_slot (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 slot smallint NOT NULL CHECK(slot IN (0,1)), actor_id text NOT NULL,
 lease_epoch mv_sf1_stage.generation_number NOT NULL DEFAULT 0,
 play_session_id uuid, auth_session_id uuid, expires_ms mv_sf1_stage.safe_counter,
 PRIMARY KEY(owner_id,world_id,generation,slot),
 UNIQUE(owner_id,world_id,generation,actor_id),
 UNIQUE(owner_id,world_id,generation,play_session_id),
 UNIQUE(owner_id,world_id,generation,auth_session_id),
 FOREIGN KEY(owner_id,world_id,generation) REFERENCES mv_sf1_stage.generation(owner_id,world_id,generation),
 FOREIGN KEY(owner_id,world_id,generation,play_session_id,auth_session_id) REFERENCES mv_sf1_stage.play_session(owner_id,world_id,generation,play_session_id,auth_session_id),
 CHECK((slot=0 AND actor_id='ren') OR (slot=1 AND actor_id='calla')),
 CHECK((play_session_id IS NULL AND auth_session_id IS NULL AND expires_ms IS NULL) OR (play_session_id IS NOT NULL AND auth_session_id IS NOT NULL AND expires_ms IS NOT NULL))
);
CREATE TABLE mv_sf1_stage.control_receipt (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 auth_session_id uuid NOT NULL, play_session_id uuid NOT NULL,
 request_id mv_sf1_stage.opaque_id NOT NULL, fingerprint mv_sf1_stage.hash32 NOT NULL,
 op text NOT NULL CHECK(op IN ('session/open','character/claim','character/release')),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 PRIMARY KEY(owner_id,world_id,generation,auth_session_id,request_id),
 FOREIGN KEY(owner_id,world_id,generation,play_session_id,auth_session_id) REFERENCES mv_sf1_stage.play_session(owner_id,world_id,generation,play_session_id,auth_session_id)
);
-- This append-only event table IS the immutable exact command receipt archive. No routine tick rows.
CREATE TABLE mv_sf1_stage.command_event (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 event_sequence mv_sf1_stage.safe_counter NOT NULL CHECK(event_sequence>0),
 command_id mv_sf1_stage.opaque_id NOT NULL, fingerprint mv_sf1_stage.hash32 NOT NULL,
 play_session_id uuid NOT NULL, auth_session_id uuid NOT NULL, client_sequence mv_sf1_stage.safe_counter NOT NULL CHECK(client_sequence>0),
 actor_id text NOT NULL CHECK(actor_id IN ('ren','calla')), applied_tick mv_sf1_stage.safe_counter NOT NULL,
 command_revision mv_sf1_stage.safe_counter NOT NULL, storage_revision mv_sf1_stage.safe_counter NOT NULL,
 command jsonb NOT NULL CHECK(jsonb_typeof(command)='object'),
 exact_result jsonb NOT NULL CHECK(jsonb_typeof(exact_result)='object'),
 PRIMARY KEY(owner_id,world_id,generation,event_sequence),
 UNIQUE(owner_id,world_id,generation,command_id),
 UNIQUE(owner_id,world_id,generation,play_session_id,client_sequence),
 FOREIGN KEY(owner_id,world_id,generation,play_session_id,auth_session_id) REFERENCES mv_sf1_stage.play_session(owner_id,world_id,generation,play_session_id,auth_session_id),
 FOREIGN KEY(owner_id,world_id,generation,actor_id) REFERENCES mv_sf1_stage.character_slot(owner_id,world_id,generation,actor_id),
 CHECK(((exact_result->>'eventSequence')::bigint=event_sequence AND (exact_result->>'storageRevision')::bigint=storage_revision) IS TRUE),
 CHECK((exact_result->>'kind'='committed') IS TRUE),
 CHECK((exact_result->'receipt'->>'commandId'=command_id AND (exact_result->'receipt'->>'appliedTick')::bigint=applied_tick AND (exact_result->'receipt'->>'commandRevision')::bigint=command_revision) IS TRUE)
);
CREATE TABLE mv_sf1_stage.checkpoint (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 storage_revision mv_sf1_stage.safe_counter NOT NULL, event_sequence mv_sf1_stage.safe_counter NOT NULL,
 current_tick mv_sf1_stage.safe_counter NOT NULL, command_revision mv_sf1_stage.safe_counter NOT NULL,
 state jsonb NOT NULL CHECK(jsonb_typeof(state)='object' AND pg_column_size(state)<=262144),
 clock jsonb NOT NULL CHECK(jsonb_typeof(clock)='object'), state_hash mv_sf1_stage.hash32 NOT NULL,
 verified_ms mv_sf1_stage.safe_counter NOT NULL,
 PRIMARY KEY(owner_id,world_id,generation,storage_revision),
 FOREIGN KEY(owner_id,world_id,generation) REFERENCES mv_sf1_stage.generation(owner_id,world_id,generation),
 CHECK(command_revision<=event_sequence)
);
ALTER TABLE mv_sf1_stage.generation ADD CONSTRAINT fk_latest_checkpoint FOREIGN KEY(owner_id,world_id,generation,latest_checkpoint_revision) REFERENCES mv_sf1_stage.checkpoint(owner_id,world_id,generation,storage_revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE mv_sf1_stage.generation ADD CONSTRAINT fk_previous_checkpoint FOREIGN KEY(owner_id,world_id,generation,previous_checkpoint_revision) REFERENCES mv_sf1_stage.checkpoint(owner_id,world_id,generation,storage_revision) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE mv_sf1_stage.migration_backup (
 owner_id uuid NOT NULL, world_id mv_sf1_stage.opaque_id NOT NULL, generation mv_sf1_stage.generation_number NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('v1_raw','v2_snapshot_raw','v2_receipts_raw')),
 source_revision mv_sf1_stage.safe_counter NOT NULL, source_key text NOT NULL, source_format text NOT NULL,
 source_raw bytea NOT NULL CHECK(octet_length(source_raw)>0), source_hash mv_sf1_stage.hash32 NOT NULL,
 PRIMARY KEY(owner_id,world_id,generation,source_kind),
 FOREIGN KEY(owner_id,world_id,generation) REFERENCES mv_sf1_stage.generation(owner_id,world_id,generation)
);
-- RLS is defense in depth. ONLY a separately provisioned trusted server login can inherit runtime.
-- Runtime policies use transaction-local verified owner GUC. Trusted role can set it, so this is defense in depth, not client authentication.
-- Edge binds verified owner after BEGIN, before any lookup; never use session-level SET or caller identity fields.
DO $roles$ DECLARE t text; owner_scope constant text := 'owner_id::text = nullif(current_setting(''mv_sf1_stage.owner_id'',true),'''') AND world_id::text = ''miniverse-stage'''; BEGIN
 FOR t IN SELECT unnest(ARRAY['world_gate','generation','play_session','character_slot','control_receipt','command_event','checkpoint','migration_backup']) LOOP
  EXECUTE format('ALTER TABLE mv_sf1_stage.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE mv_sf1_stage.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_admin ON mv_sf1_stage.%I TO mv_sf1_stage_owner USING (true) WITH CHECK (true)',t);
  IF t <> 'migration_backup' THEN EXECUTE format('CREATE POLICY runtime_read ON mv_sf1_stage.%I FOR SELECT TO mv_sf1_stage_runtime USING (%s)',t,owner_scope); END IF;
  IF t IN ('generation','play_session','character_slot') THEN EXECUTE format('CREATE POLICY runtime_update ON mv_sf1_stage.%I FOR UPDATE TO mv_sf1_stage_runtime USING (%s) WITH CHECK (%s)',t,owner_scope,owner_scope); END IF;
  IF t IN ('play_session','control_receipt','command_event','checkpoint') THEN EXECUTE format('CREATE POLICY runtime_insert ON mv_sf1_stage.%I FOR INSERT TO mv_sf1_stage_runtime WITH CHECK (%s)',t,owner_scope); END IF;
 END LOOP;
END $roles$;
CREATE POLICY runtime_lock ON mv_sf1_stage.world_gate FOR UPDATE TO mv_sf1_stage_runtime USING(owner_id::text = nullif(current_setting('mv_sf1_stage.owner_id',true),'') AND world_id::text = 'miniverse-stage') WITH CHECK(owner_id::text = nullif(current_setting('mv_sf1_stage.owner_id',true),'') AND world_id::text = 'miniverse-stage' AND lock_marker=false);
REVOKE ALL ON ALL TABLES IN SCHEMA mv_sf1_stage FROM PUBLIC,anon,authenticated,service_role,mv_sf1_stage_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA mv_sf1_stage FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON mv_sf1_stage.world_gate,mv_sf1_stage.generation,mv_sf1_stage.play_session,mv_sf1_stage.character_slot,mv_sf1_stage.control_receipt,mv_sf1_stage.command_event,mv_sf1_stage.checkpoint TO mv_sf1_stage_runtime;
GRANT UPDATE(lock_marker) ON mv_sf1_stage.world_gate TO mv_sf1_stage_runtime;
GRANT UPDATE(state,state_hash,current_tick,command_revision,event_sequence,storage_revision,anchor_tick,anchor_server_time_ms,running,active_until_ms,last_server_time_ms,latest_checkpoint_revision,previous_checkpoint_revision) ON mv_sf1_stage.generation TO mv_sf1_stage_runtime;
GRANT INSERT ON mv_sf1_stage.play_session,mv_sf1_stage.control_receipt,mv_sf1_stage.command_event,mv_sf1_stage.checkpoint TO mv_sf1_stage_runtime;
GRANT UPDATE(last_client_sequence) ON mv_sf1_stage.play_session TO mv_sf1_stage_runtime;
GRANT UPDATE(lease_epoch,play_session_id,auth_session_id,expires_ms) ON mv_sf1_stage.character_slot TO mv_sf1_stage_runtime;
-- No runtime DELETE, no migration backup access, no gate/identity mutation; no public API grants.
COMMIT;
