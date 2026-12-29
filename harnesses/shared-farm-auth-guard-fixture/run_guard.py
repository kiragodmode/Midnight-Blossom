#!/usr/bin/env python3
"""Disposal-only test. No real Supabase, actual JWT, or production schema."""
import importlib.util, pathlib, tempfile, subprocess, time, concurrent.futures as cf, os
BASE=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('fixture',BASE.parent/'shared-farm-pg17-acceptance'/'run_pg17_acceptance.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
A='00000000-0000-4000-8000-000000000001'
S='00000000-0000-4000-8000-000000000002'
T='00000000-0000-4000-8000-000000000003'
FOREIGN='00000000-0000-4000-8000-000000000004'
EXPIRED='00000000-0000-4000-8000-000000000006'
due="(floor(extract(epoch from clock_timestamp())*1000)::bigint+60000)"
q=m.q
def sql_guard(s,owner=A,exp=due):
 return f"SELECT mv_fixture_private.lock_verified_session({q(owner)},{q(s)},{exp});"
def scoped(s,owner=A):return f"BEGIN; SET LOCAL ROLE mv_fixture_runtime; SELECT set_config('mv_sf1.owner_id',{q(owner)},true); SET LOCAL lock_timeout='5s'; {s}\nCOMMIT;"
def result(f,s,owner=A,exp=due):return f.sql(scoped(sql_guard(s,owner,exp),owner)).splitlines()[-1]
def await_state(f,name,clause):
 until=time.monotonic()+8
 while time.monotonic()<until:
  if f.sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name={q(name)} AND {clause}")=='1':return
  time.sleep(.03)
 raise RuntimeError('STATE_NOT_OBSERVED '+name)
def main():
 m.verify();bins=m.discover()
 if not bins or os.geteuid()==0:raise RuntimeError('NATIVE_PG17_REQUIRED_NONROOT')
 with tempfile.TemporaryDirectory(prefix='mv-auth-guard-') as tmp:
  f=m.Fixture(bins,tmp)
  try:
   f.start();f.sql((BASE/'fixture.sql').read_text())
   assert result(f,S)=='t' and result(f,T)=='t'
   assert result(f,FOREIGN)=='f' and result(f,EXPIRED)=='f' and result(f,S,exp='0')=='f'
   assert result(f,FOREIGN,owner='00000000-0000-4000-8000-000000000005')=='f'
   assert f.sql(f"BEGIN; SET LOCAL ROLE mv_fixture_runtime; {sql_guard(S)} COMMIT;").splitlines()[-1]=='f'
   f.sql("SET ROLE mv_fixture_runtime; SELECT * FROM mv_fixture_auth.sessions;",expect_failure=True)
   f.sql("SET ROLE mv_fixture_anon; "+sql_guard(S),expect_failure=True)
   print('PASS allowed owner/session, expiry, scope, direct role denial',flush=True)
   def interactive(name):
    return subprocess.Popen(f.args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env={**f.env,'PGAPPNAME':name},text=True,bufsize=1)
   def send(p,s):p.stdin.write(s+'\n');p.stdin.flush()
   holder=interactive('guard-holder')
   try:
    send(holder,f"BEGIN; SET LOCAL ROLE mv_fixture_runtime; SELECT set_config('mv_sf1.owner_id',{q(A)},true); {sql_guard(S)}")
    await_state(f,'guard-holder',"state='idle in transaction'")
    with cf.ThreadPoolExecutor(max_workers=1) as pool:
     revoke=pool.submit(f.sql,f"DELETE FROM mv_fixture_auth.sessions WHERE id={q(S)};",'guard-delete',False,12)
     await_state(f,'guard-delete',"wait_event_type='Lock'")
     assert not revoke.done()
     send(holder,'COMMIT;\n\\q');assert holder.wait(timeout=5)==0
     assert holder.stdout.read().splitlines()[-1]=='t'
     revoke.result()
    assert result(f,S)=='f' and result(f,T)=='t'
    print('PASS admission-before-revocation linearizes; delete waits; other session survives',flush=True)
   finally:
    if holder.poll() is None:holder.kill();holder.wait(timeout=5)
   revoker=interactive('guard-revoker')
   try:
    send(revoker,f"BEGIN; DELETE FROM mv_fixture_auth.sessions WHERE id={q(T)};")
    await_state(f,'guard-revoker',"state='idle in transaction'")
    with cf.ThreadPoolExecutor(max_workers=1) as pool:
     guard=pool.submit(f.sql,scoped(sql_guard(T)),'guard-after-delete',False,12)
     await_state(f,'guard-after-delete',"wait_event_type='Lock'")
     send(revoker,'COMMIT;\n\\q');assert revoker.wait(timeout=5)==0
     assert guard.result().splitlines()[-1]=='f'
    print('PASS revocation-before-admission denies old verified token identity',flush=True)
   finally:
    if revoker.poll() is None:revoker.kill();revoker.wait(timeout=5)
   print('AUTH_GUARD_SYNTHETIC_NATIVE_PASS (not real Auth/JWT or production permission)',flush=True)
  finally:f.stop()
if __name__=='__main__':main()
