#!/usr/bin/env python3
"""Disposal-only PG17 isolation test; never accepts a URI or authentic user."""
import importlib.util,pathlib,tempfile,os
BASE=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('f',BASE.parent/'shared-farm-pg17-acceptance'/'run_pg17_acceptance.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
A='00000000-0000-4000-8000-000000000001';B='00000000-0000-4000-8000-000000000002'
q=m.q
def main():
 m.verify();bins=m.discover()
 if not bins or os.geteuid()==0:raise RuntimeError('NATIVE_PG17_REQUIRED_NONROOT')
 with tempfile.TemporaryDirectory(prefix='mv-stage-schema-') as tmp:
  f=m.Fixture(bins,tmp)
  try:
   f.start();f.sql('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;')
   f.sql((BASE/'stage-schema.PROPOSAL.sql').read_text())
   f.sql(f"BEGIN; SET LOCAL ROLE mv_sf1_stage_owner; INSERT INTO mv_sf1_stage.world_gate(owner_id,world_id) VALUES ({q(A)},'miniverse-stage'),({q(A)},'other-world'),({q(B)},'miniverse-stage'); COMMIT;")
   scoped=lambda x: f"BEGIN; SET LOCAL ROLE mv_sf1_stage_runtime; SELECT set_config('mv_sf1_stage.owner_id',{q(A)},true); {x}\nCOMMIT;"
   assert f.sql(scoped('SELECT count(*) FROM mv_sf1_stage.world_gate;')).splitlines()[-1]=='1'
   assert f.sql(scoped("SELECT count(*) FROM mv_sf1_stage.world_gate WHERE world_id='other-world';")).splitlines()[-1]=='0'
   assert f.sql(scoped(f"SELECT count(*) FROM mv_sf1_stage.world_gate WHERE owner_id={q(B)};")).splitlines()[-1]=='0'
   assert f.sql("SET ROLE mv_sf1_stage_runtime; SELECT count(*) FROM mv_sf1_stage.world_gate;")=='0'
   for role in ['anon','authenticated','service_role']:
    f.sql(f"SET ROLE {role}; SELECT * FROM mv_sf1_stage.world_gate;",expect_failure=True)
   f.sql(scoped("SELECT * FROM mv_sf1_stage.migration_backup;"),expect_failure=True)
   f.sql(scoped("UPDATE mv_sf1_stage.world_gate SET gate_state='active';"),expect_failure=True)
   assert f.sql("SELECT count(*) FROM pg_namespace WHERE nspname='mv_sf1';")=='0'
   print('STAGE_SCHEMA_SYNTHETIC_NATIVE_PASS: world/owner and role isolation; production schema not present',flush=True)
  finally:f.stop()
if __name__=='__main__':main()
