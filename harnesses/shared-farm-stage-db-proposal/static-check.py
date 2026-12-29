from pathlib import Path
import re,ast,hashlib,subprocess
s=Path('stage-schema.sql').read_text();g=Path('stage-guard.sql').read_text();seed=Path('stage-seed.psql').read_text();login=Path('stage-login-role.sql').read_text();services=[p.read_text() for p in Path('src').glob('*service-internal.mjs')]
checks={
 'private stage schema only': 'CREATE SCHEMA mv_sf1_stage ' in s and 'CREATE SCHEMA mv_sf1 ' not in s,
 'fixed world': "CHECK (world_id='miniverse-stage')" in s and all('miniverse-stage' in x for x in services),
 'new no-login roles': 'NOLOGIN NOSUPERUSER' in s and 'NOLOGIN NOSUPERUSER' in login,
 'no auth grants or DDL': not re.search(r'(?:GRANT|ALTER|CREATE|DROP|REVOKE)\b[^;]*\b(?:ON|TABLE|SCHEMA)\s+auth\.',g,re.I),
 'auth existing permission preflight': 'HOLD_EXISTING_ADMIN_CANNOT_LOCK_AUTH_SESSION' in g and 'has_column_privilege' in g,
 'private admin-owned function': 'CREATE SCHEMA mv_sf1_stage_private;' in g and 'SECURITY DEFINER SET search_path=\'\'' in g and 'SET ROLE' not in '\n'.join(l for l in g.splitlines() if not l.lstrip().startswith('--')),
 'auth.uid exact': 'auth.uid() IS DISTINCT FROM p_owner' in g,
 'fixed allowlist exact': 'owner_allowlist' in g and 'CHECK(singleton)' in g,
 'transaction claims cross-check': all(x in g for x in ("request.jwt.claims","claims->>'session_id'","claimed_exp_ms IS DISTINCT FROM p_exp_ms")),
 'exact session row locked': 'WHERE s.id=p_session AND s.user_id=p_owner FOR SHARE' in g,
 'JWT and current row deadline': 'now_ms<p_exp_ms' in g and 'expires_at>pg_catalog.clock_timestamp()' in g,
 'private execute only runtime': 'FROM PUBLIC,anon,authenticated,service_role,mv_sf1_stage_runtime' in g and 'TO mv_sf1_stage_runtime;' in g,
 'no dynamic SQL': 'EXECUTE format' not in g,
 'private owner binding held': ":'stage_owner'" in seed and "'miniverse-stage','held'" in seed and "SET gate_state='active'" not in seed,
 'zero production references': 'public.miniverse_world_saves' not in s+g+seed+login,
 'verified transaction context every lane': all("set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)" in x for x in services),
 'guard every lane': all('mv_sf1_stage_private.lock_verified_session' in x for x in services),
 'production authorization held': 'productionAuthorized:false' in Path('src/portable-kernel.mjs').read_text(),
 'no actual owner UUID in stage templates': not re.search(r'\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b',s+g+seed+login),
 'seed reproducible': subprocess.check_output(['python','render-seed.py'],text=True)==seed,
}
for p in Path('.').glob('*.py'):ast.parse(p.read_text())
for name,v in checks.items():print(('PASS' if v else 'FAIL'),name)
print(f'{sum(checks.values())}/{len(checks)} static text checks; no native SQL execution or actual Auth verification')
assert all(checks.values())
