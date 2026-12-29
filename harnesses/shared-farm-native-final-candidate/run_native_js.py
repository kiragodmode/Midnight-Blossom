#!/usr/bin/env python3
"""Fresh Unix-socket PG17 only. No user/production DSN accepted. Run on authorized isolated CI."""
import os, pathlib, subprocess, tempfile, json, hashlib, sys, secrets, shutil
from disposable import Fixture, discover, verify, q
BASE=pathlib.Path(__file__).resolve().parent
OWNER='00000000-0000-4000-8000-000000000001';W='agriculture'
def main():
 verify();print('PASS exact proposal/REV7 pin verification',flush=True)
 bins=discover();node=shutil.which('node')
 if not bins or not node or os.geteuid()==0:
  print('BLOCKED: native PG17/node unavailable or root user; ZERO native JS cases');return 2
 # Local driver only; no install, no network. Probe without credentials.
 probe=subprocess.run([node,'-e',"require('pg'); console.log('node-pg available')"],env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},capture_output=True,text=True)
 if probe.returncode:print('BLOCKED: local node-pg unavailable; ZERO native JS cases');return 2
 with tempfile.TemporaryDirectory(prefix='mv-sf1-native-js-',dir='/tmp') as tmp:
  f=Fixture(bins,tmp)
  try:
   f.start();f.sql('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;');f.sql((BASE/'pinned'/'schema-proposal.sql').read_text())
   f.sql('CREATE ROLE fixture_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT; GRANT mv_sf1_runtime TO fixture_runtime;');f.sql((BASE/'pinned'/'auth-guard-adapted.sql').read_text())
   st=json.loads((BASE/'expected-core2.json').read_text());st['worldId']=W;txt=json.dumps(st,sort_keys=True,separators=(',',':'),ensure_ascii=False);digest=hashlib.sha256(txt.encode()).hexdigest()
   # Authoritative clock from fresh local PG, gate fixture is staged then explicitly activated only here.
   f.sql(f"""BEGIN; SET LOCAL ROLE mv_sf1_owner;
INSERT INTO mv_sf1.world_gate(owner_id,world_id) VALUES ({q(OWNER)},{q(W)});
WITH t AS (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint n)
INSERT INTO mv_sf1.generation(owner_id,world_id,generation,state,state_hash,current_tick,command_revision,event_sequence,storage_revision,anchor_tick,anchor_server_time_ms,running,active_until_ms,last_server_time_ms)
SELECT {q(OWNER)},{q(W)},1,{q(txt)}::jsonb,decode({q(digest)},'hex'),{st['tick']},{st['commandRevision']},{st['commandRevision']},{st['storageRevision']},{st['tick']},n,false,n,n FROM t;
INSERT INTO mv_sf1.character_slot(owner_id,world_id,generation,slot,actor_id) VALUES ({q(OWNER)},{q(W)},1,0,'ren'),({q(OWNER)},{q(W)},1,1,'calla');
UPDATE mv_sf1.world_gate SET gate_state='active',active_generation=1 WHERE owner_id={q(OWNER)} AND world_id={q(W)};
-- Fixture-only fault injection: rollback after event/session writes when a particular accepted move reaches state CAS.
CREATE FUNCTION mv_sf1.fixture_reject_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.command_revision>OLD.command_revision AND NEW.state #>> '{{modules,core,data,movementTargets,ren,x}}'='9999' THEN RAISE EXCEPTION 'synthetic rollback fixture' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
REVOKE EXECUTE ON FUNCTION mv_sf1.fixture_reject_move() FROM PUBLIC;
CREATE TRIGGER fixture_reject_move BEFORE UPDATE ON mv_sf1.generation FOR EACH ROW EXECUTE FUNCTION mv_sf1.fixture_reject_move();
COMMIT;""")
   marker=pathlib.Path(tmp)/'native-fixture.json';marker.write_text(json.dumps({'socket':str(f.sock),'port':f.port,'nonce':secrets.token_hex(32),'pid':os.getpid()}));marker.chmod(0o600)
   env={**f.env,'MV_NATIVE_FIXTURE':str(marker)}
   run=subprocess.run([node,str(BASE/'test-native-services.mjs')],env=env,capture_output=True,text=True,timeout=120)
   print(run.stdout,end='');print(run.stderr,end='',file=sys.stderr)
   if run.returncode:return 1
   # Final readback through administrative local fixture, no actual user identity or data.
   stats=f.sql('SELECT command_revision||\':\'||event_sequence||\':\'||storage_revision FROM mv_sf1.generation;')
   print('DISPOSABLE_FINAL_REVISIONS '+stats,flush=True)
   return 0
  finally:f.stop()
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as e:print('FAIL_OR_BLOCKED '+str(e),file=sys.stderr);sys.exit(1)
