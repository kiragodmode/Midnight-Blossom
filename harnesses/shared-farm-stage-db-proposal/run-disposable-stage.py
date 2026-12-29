#!/usr/bin/env python3
"""Execute stage templates only on fresh disposable PG17, no remote/production DSN accepted."""
import sys,os,pathlib,tempfile,subprocess,hashlib
BASE=pathlib.Path(__file__).resolve().parent
sys.path.insert(0,str(BASE/'fixtures'))
from disposable import Fixture,discover

def main():
 bins=discover()
 if bins is None or os.geteuid()==0:print('BLOCKED_NATIVE_PG17_UNAVAILABLE_OR_ROOT; ZERO native stage tests executed.');return 2
 with tempfile.TemporaryDirectory(prefix='mv-sf1-disposable-stage-',dir='/tmp') as tmp:
  f=Fixture(bins,tmp)
  try:
   f.start();f.sql((BASE/'fixtures/native-stage-guard.sql').read_text());f.sql((BASE/'stage-schema.sql').read_text());f.sql((BASE/'stage-guard.sql').read_text());f.sql((BASE/'stage-login-role.sql').read_text())
   # psql privately bound fixture identity only (not a real owner).
   run=subprocess.run(f.args+['-v','stage_owner=00000000-0000-4000-8000-000000000001','-f',str(BASE/'stage-seed.psql')],env=f.env,capture_output=True,text=True,timeout=30)
   if run.returncode:raise RuntimeError('SYNTHETIC_STAGE_SEED_FAILED '+run.stderr[-500:])
   f.sql((BASE/'fixtures/native-stage-assertions.sql').read_text());print('NATIVE_SYNTHETIC_STAGE_GUARD_PASS: exact templates, held seed, auth.uid context, proof lookup, expiry/revocation and role isolation. NOT real Supabase authentication.')
   return 0
  finally:f.stop()
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as e:print('FAIL_OR_BLOCKED '+str(e),file=sys.stderr);sys.exit(1)
