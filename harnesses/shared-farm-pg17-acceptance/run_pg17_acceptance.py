#!/usr/bin/env python3
"""Local-only PostgreSQL 17 synthetic integration acceptance. NEVER connects to an existing server."""
import concurrent.futures as cf
import hashlib, json, os, pathlib, re, shutil, subprocess, tempfile, time, uuid, sys
BASE=pathlib.Path(__file__).resolve().parent
PIN={'schema-proposal.sql':'5af5a5f43c84f87b6925f4397b868dc400549654b0279389231a587ff4d78ad7','transaction-handler.md':'04cba75fad6ca50ba185df4775fa77ff7e4e83bbd6a1e4d7ca8d902a5dbf642e','disposable-acceptance.sql':'de589fd03d40b184263b4561ace22694057d1f6f00ae8f3ae68e9c355f124300','expected-core2.json':'59b70187aab0976b115277e67ffe2e9d4ea30e405b44522b49c8e5378190b112','shared-command.json':'c78ddb7524796caf0c9e4c76a974d31ce7518d8c9f61a9522c0e7bc6dd80c212','shared-receipt.json':'dd21e8fae2efd42784ce25eaf7c3ef6b8eb1dce107d03f139dfd07ee9019345c'}
A='00000000-0000-4000-8000-000000000001'; B='00000000-0000-4000-8000-000000000004'; W='race_world'; N=100
# Exact executable directory only; no remote installer/package fallback.
def discover():
    for path in [pathlib.Path('/usr/lib/postgresql/17/bin'),pathlib.Path('/usr/local/pgsql/bin'),pathlib.Path(shutil.which('initdb') or '/nonexistent').parent]:
        names=('initdb','pg_ctl','psql','postgres')
        if all((path/n).is_file() and os.access(path/n,os.X_OK) for n in names):
            bins={n:str(path/n) for n in names}
            out=subprocess.run([bins['postgres'],'--version'],capture_output=True,text=True,timeout=5,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'}).stdout
            if re.search(r'PostgreSQL\) 17(?:\.|\s|$)',out):return bins
    return None

def fail(msg):raise RuntimeError(msg)
def verify():
    for name,digest in PIN.items():
        if hashlib.sha256((BASE/'pinned'/name).read_bytes()).hexdigest()!=digest:fail('PIN_HASH_MISMATCH '+name)

def q(s):return "'"+str(s).replace("'","''")+"'"
def hx(s):return hashlib.sha256(s.encode()).hexdigest()
def proof_hash(owner,world,generation,auth,play,secret):
    vals=[b'mv-sf1-play-proof-v1',owner.encode(),world.encode(),str(generation).encode(),auth.encode(),play.encode(),secret]
    return hashlib.sha256(b''.join(len(x).to_bytes(4,'big')+x for x in vals)).hexdigest()

def actor(i):
    play=str(uuid.UUID(int=1000+i));auth=str(uuid.UUID(int=2000+i));secret=hashlib.sha256(f'synthetic-{i}'.encode()).digest();return play,auth,proof_hash(A,W,1,auth,play,secret)

class Fixture:
    def __init__(self,bins,tmp):
        self.b=bins;self.tmp=pathlib.Path(tmp);self.data=self.tmp/'data';self.sock=self.tmp/'s';self.sock.mkdir(mode=0o700);self.port=55417
        # No inherited libpq variables, application credentials, service files or .pgpass.
        self.env={'PATH':str(pathlib.Path(bins['postgres']).parent)+':/usr/bin:/bin','LC_ALL':'C','HOME':tmp,'PGPASSFILE':str(self.tmp/'no-password-file'),'PGCONNECT_TIMEOUT':'5'}
        self.args=[bins['psql'],'-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-h',str(self.sock),'-p',str(self.port),'-U','fixture_admin','-d','postgres']
        self.started=False
    def proc(self,args,**kw):return subprocess.run(args,env=self.env,capture_output=True,text=True,timeout=kw.pop('timeout',60),**kw)
    def start(self):
        x=self.proc([self.b['initdb'],'-D',str(self.data),'--auth=trust','--no-locale','--encoding=UTF8','--username=fixture_admin']);
        if x.returncode:fail('INITDB_FAILED '+x.stderr[-500:])
        # New DB only; no TCP listener; only private socket directory and disposable cluster.
        with (self.data/'postgresql.conf').open('a') as f:f.write("\nlisten_addresses = ''\nunix_socket_directories = "+q(str(self.sock))+"\nunix_socket_permissions = 0700\nport = 55417\nmax_connections = 120\nshared_buffers = '24MB'\nfsync = on\n")
        x=self.proc([self.b['pg_ctl'],'-D',str(self.data),'-l',str(self.tmp/'postgres.log'),'-w','start'],timeout=30)
        self.started=(self.data/'postmaster.pid').exists()
        if x.returncode:fail('PG_START_FAILED '+x.stderr[-500:])
        self.started=True
        if self.sql('SHOW listen_addresses;')!='':fail('TCP_LISTENER_NOT_DISABLED')
        if int(self.sql('SHOW server_version_num;'))//10000!=17:fail('WRONG_SERVER_MAJOR')
        if self.sql('SELECT current_user;')!='fixture_admin':fail('WRONG_LOCAL_IDENTITY')
    def stop(self):
        if self.started:
            x=self.proc([self.b['pg_ctl'],'-D',str(self.data),'-m','fast','-w','stop'],timeout=30)
            if x.returncode:fail('DISPOSABLE_STOP_FAILED')
            self.started=False
    def sql(self,sql,app='sf1-acceptance',expect_failure=False,timeout=60):
        x=subprocess.run(self.args,input=sql,env={**self.env,'PGAPPNAME':app},capture_output=True,text=True,timeout=timeout)
        if expect_failure:
            if x.returncode==0:fail('EXPECTED_SQL_FAILURE '+app)
            return x.stderr.strip()
        if x.returncode:fail('SQL_FAILED '+app+': '+x.stderr[-600:])
        return x.stdout.strip()
    def scope(self,sql,owner=A,commit=True):
        return f"BEGIN; SET LOCAL ROLE mv_sf1_runtime; SELECT set_config('mv_sf1.owner_id',{q(owner)},true); SET LOCAL lock_timeout='25s'; SET LOCAL statement_timeout='30s';\n{sql}\n{'COMMIT' if commit else 'ROLLBACK'};"
    def lock(self):return f"SELECT lock_marker FROM mv_sf1.world_gate WHERE owner_id={q(A)} AND world_id={q(W)} FOR UPDATE; SELECT generation FROM mv_sf1.generation WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 FOR UPDATE; SELECT slot FROM mv_sf1.character_slot WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 ORDER BY slot FOR UPDATE;"
    def claim_sql(self,i,slot=0):
        play,auth,ph=actor(i)
        # Trusted test SQL models lock/order/fence admission, not the absent Edge handler or JWT verifier.
        return self.scope(self.lock()+f"""
INSERT INTO mv_sf1.play_session(owner_id,world_id,generation,play_session_id,auth_session_id,proof_hash,created_ms)
VALUES ({q(A)},{q(W)},1,{q(play)},{q(auth)},decode({q(ph)},'hex'),0)
ON CONFLICT(owner_id,world_id,generation,auth_session_id) DO NOTHING;
WITH nowms AS MATERIALIZED (SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint AS n),
claimed AS (UPDATE mv_sf1.character_slot s SET play_session_id={q(play)},auth_session_id={q(auth)},expires_ms=n+30000,lease_epoch=lease_epoch+1 FROM nowms WHERE s.owner_id={q(A)} AND s.world_id={q(W)} AND s.generation=1 AND s.slot={slot} AND (s.expires_ms IS NULL OR s.expires_ms<=n) AND EXISTS(SELECT 1 FROM mv_sf1.play_session p WHERE p.owner_id=s.owner_id AND p.world_id=s.world_id AND p.generation=s.generation AND p.play_session_id={q(play)} AND p.auth_session_id={q(auth)} AND p.proof_hash=decode({q(ph)},'hex')) AND NOT EXISTS(SELECT 1 FROM mv_sf1.character_slot t WHERE t.owner_id=s.owner_id AND t.world_id=s.world_id AND t.generation=s.generation AND t.auth_session_id={q(auth)} AND t.expires_ms>n) RETURNING 1)
SELECT CASE WHEN count(*)=1 THEN 'CLAIMED' ELSE 'BUSY' END FROM claimed;
""")

def main():
    verify();print('PASS exact proposal v2 + REV7 fixture hashes (6/6)',flush=True)
    bins=discover()
    if not bins:print('BLOCKED_NATIVE_PG17_UNAVAILABLE: required local postgres/initdb/pg_ctl/psql version 17 not found. ZERO native tests executed.',flush=True);return 2
    if os.geteuid()==0:print('BLOCKED_ROOT_EXECUTION: run as non-root disposable user; ZERO native tests executed.');return 2
    with tempfile.TemporaryDirectory(prefix='mv-sf1-pg17-') as tmp:
        f=Fixture(bins,tmp)
        try:
            f.start()
            print('PASS isolated new PostgreSQL 17 Unix-socket cluster; no TCP listener',flush=True)
            f.sql("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;")
            f.sql((BASE/'pinned'/'schema-proposal.sql').read_text());print('PASS exact pinned DDL applied only to disposable cluster',flush=True)
            f.sql((BASE/'pinned'/'disposable-acceptance.sql').read_text()); print('PASS pinned RLS, GUC reset, grants and two-slot fixture',flush=True)
            state=json.loads((BASE/'pinned'/'expected-core2.json').read_text());state['worldId']=W
            payload=json.dumps(state,separators=(',',':'),sort_keys=True);digest=hx(payload)
            f.sql(f"""BEGIN; SET LOCAL ROLE mv_sf1_owner;
INSERT INTO mv_sf1.world_gate(owner_id,world_id) VALUES ({q(A)},{q(W)}),({q(B)},{q(W)});
INSERT INTO mv_sf1.generation(owner_id,world_id,generation,state,state_hash,current_tick,command_revision,event_sequence,storage_revision,anchor_tick,anchor_server_time_ms,running,active_until_ms,last_server_time_ms)
VALUES ({q(A)},{q(W)},1,{q(payload)}::jsonb,decode({q(digest)},'hex'),{state['tick']},{state['commandRevision']},0,0,{state['tick']},0,false,0,0),({q(B)},{q(W)},1,{q(payload)}::jsonb,decode({q(digest)},'hex'),{state['tick']},{state['commandRevision']},0,0,{state['tick']},0,false,0,0);
INSERT INTO mv_sf1.character_slot(owner_id,world_id,generation,slot,actor_id) VALUES ({q(A)},{q(W)},1,0,'ren'),({q(A)},{q(W)},1,1,'calla'),({q(B)},{q(W)},1,0,'ren'),({q(B)},{q(W)},1,1,'calla');
UPDATE mv_sf1.world_gate SET gate_state='active',active_generation=1 WHERE world_id={q(W)};
COMMIT;""")
            # Hold same world gate lock until all 100 observed concurrently waiting in PostgreSQL.
            gate=subprocess.Popen(f.args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env={**f.env,'PGAPPNAME':'sf1-gate-holder'},text=True,bufsize=1)
            try:
                gate.stdin.write(f"BEGIN; SELECT lock_marker FROM mv_sf1.world_gate WHERE owner_id={q(A)} AND world_id={q(W)} FOR UPDATE; SELECT 'READY';\n");gate.stdin.flush()
                # Poll the known holder through a separate local connection; avoid blocking pipe readiness indefinitely.
                until=time.monotonic()+10
                while time.monotonic()<until:
                    if f.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='sf1-gate-holder' AND state='idle in transaction';")=='1': break
                    time.sleep(.05)
                else:fail('GATE_HOLDER_NOT_READY')
                with cf.ThreadPoolExecutor(max_workers=N) as pool:
                    jobs=[pool.submit(f.sql,f.claim_sql(i),f'sf1-race-{i}',False,45) for i in range(N)]
                    until=time.monotonic()+19;peak=0
                    while time.monotonic()<until:
                        peak=max(peak,int(f.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name LIKE 'sf1-race-%' AND wait_event_type='Lock';")))
                        if peak==N:break
                        time.sleep(.1)
                    gate.stdin.write('COMMIT;\n\\q\n');gate.stdin.flush();gate.wait(timeout=5)
                    outcomes=[j.result().splitlines()[-1] for j in jobs]
                if peak!=N:fail(f'NATIVE_CONCURRENCY_NOT_PROVEN peak={peak}/{N}')
                if outcomes.count('CLAIMED')!=1 or outcomes.count('BUSY')!=N-1:fail(f'CLAIM_RACE_INVARIANT {outcomes.count("CLAIMED")}')
                winner=outcomes.index('CLAIMED');print(f'PASS native same-slot race: {peak} simultaneous lock waiters, 1 claim, 99 busy',flush=True)
            finally:
                if gate.poll() is None:gate.kill();gate.wait(timeout=5)
            # Winner cannot get both slots; distinct Auth session can claim second.
            if f.sql(f.claim_sql(winner,1)).splitlines()[-1]!='BUSY':fail('SAME_SESSION_TWO_SLOTS')
            other=(winner+1)%N
            if f.sql(f.claim_sql(other,1)).splitlines()[-1]!='CLAIMED':fail('DISTINCT_SESSION_SECOND_SLOT')
            print('PASS same session second slot denied; distinct auth second slot claimed',flush=True)
            # Proof/auth/owner binding in query: fixture verifies DB predicate only, not constant-time handler or JWT.
            play,auth,ph=actor(winner);_,otherauth,otherph=actor(other)
            base=f"SELECT count(*) FROM mv_sf1.play_session WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 AND play_session_id={q(play)}"
            for a,h,expect in [(auth,ph,'1'),(otherauth,ph,'0'),(auth,otherph,'0'),(auth,'00'*32,'0')]:
                result=f.sql(f.scope(base+f" AND auth_session_id={q(a)} AND proof_hash=decode({q(h)},'hex');")).splitlines()[-1]
                if result!=expect:fail('PROOF_AUTH_SCOPE')
            if f.sql(f.scope(base+';',owner=B)).splitlines()[-1]!='0':fail('PROOF_OWNER_SCOPE')
            # Same auth with a replacement play session/proof cannot bypass uniqueness; runtime cannot rotate proof.
            newplay=str(uuid.UUID(int=9000));f.sql(f.scope(f"INSERT INTO mv_sf1.play_session(owner_id,world_id,generation,play_session_id,auth_session_id,proof_hash,created_ms) VALUES ({q(A)},{q(W)},1,{q(newplay)},{q(auth)},decode({q(otherph)},'hex'),0);"),expect_failure=True)
            f.sql(f.scope(f"UPDATE mv_sf1.play_session SET proof_hash=decode({q(otherph)},'hex') WHERE owner_id={q(A)} AND world_id={q(W)} AND play_session_id={q(play)};"),expect_failure=True)
            for role in ('anon','authenticated','service_role'):
                f.sql(f'BEGIN; SET LOCAL ROLE {role}; SELECT * FROM mv_sf1.play_session; COMMIT;',expect_failure=True)
            print('PASS native proof-hash/auth/session and RLS owner predicates, immutable proof and direct client role denial (synthetic trusted identity)',flush=True)
            # Exact command event + state revision rollback then commit. No reducer: this is DB atomicity fixture only.
            cmd={'id':'fixture_cmd','worldId':W,'actorId':'ren','type':'core/move','payload':{'x':1000,'z':1000}}
            receipt={'kind':'committed','protocolVersion':1,'worldGeneration':'1','receipt':{'commandId':'fixture_cmd','status':'accepted','appliedTick':state['tick'],'commandRevision':state['commandRevision']+1},'eventSequence':1,'storageRevision':1}
            cj=json.dumps(cmd,sort_keys=True,separators=(',',':'));rj=json.dumps(receipt,sort_keys=True,separators=(',',':'));fp=hx(cj)
            cstate=json.loads(payload);cstate['storageRevision']=1;cstate['commandRevision']=state['commandRevision']+1;cstate['modules']['core']['data']['movementTargets']['ren']={'x':1000,'z':1000};cs=json.dumps(cstate,separators=(',',':'),sort_keys=True)
            app=f"""
INSERT INTO mv_sf1.command_event(owner_id,world_id,generation,event_sequence,command_id,fingerprint,play_session_id,auth_session_id,client_sequence,actor_id,applied_tick,command_revision,storage_revision,command,exact_result) VALUES ({q(A)},{q(W)},1,1,'fixture_cmd',decode({q(fp)},'hex'),{q(play)},{q(auth)},1,'ren',{state['tick']},{state['commandRevision']+1},1,{q(cj)}::jsonb,{q(rj)}::jsonb);
UPDATE mv_sf1.play_session SET last_client_sequence=1 WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 AND play_session_id={q(play)} AND last_client_sequence=0;
UPDATE mv_sf1.generation SET state={q(cs)}::jsonb,state_hash=decode({q(hx(cs))},'hex'),command_revision={state['commandRevision']+1},event_sequence=1,storage_revision=1 WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 AND storage_revision=0;
"""
            f.sql(f.scope(f.lock()+app+"SELECT 1/0;"),expect_failure=True)
            verify_sql=f"SELECT (SELECT count(*) FROM mv_sf1.command_event WHERE owner_id={q(A)} AND world_id={q(W)})||':'||(SELECT storage_revision FROM mv_sf1.generation WHERE owner_id={q(A)} AND world_id={q(W)})||':'||(SELECT last_client_sequence FROM mv_sf1.play_session WHERE owner_id={q(A)} AND world_id={q(W)} AND play_session_id={q(play)});"
            if f.sql(f.scope(verify_sql)).splitlines()[-1]!='0:0:0':fail('PARTIAL_ROLLBACK')
            f.sql(f.scope(f.lock()+app));
            if f.sql(f.scope(verify_sql)).splitlines()[-1]!='1:1:1':fail('ATOMIC_COMMIT')
            result_sql=f"SELECT exact_result::text FROM mv_sf1.command_event WHERE owner_id={q(A)} AND world_id={q(W)} AND generation=1 AND command_id='fixture_cmd' AND fingerprint=decode({q(fp)},'hex') AND auth_session_id={q(auth)} AND play_session_id={q(play)};"
            got=json.loads(f.sql(f.scope(result_sql)).splitlines()[-1]);assert got==receipt
            if f.sql(f.scope(verify_sql)).splitlines()[-1]!='1:1:1':fail('RETRY_MUTATED')
            # Database uniqueness prevents a second insert if application neglects exact receipt lookup.
            f.sql(f.scope(f.lock()+app),expect_failure=True)
            if f.sql(f.scope(verify_sql)).splitlines()[-1]!='1:1:1':fail('DUPLICATE_MUTATED')
            print('PASS native atomic event+sequence+state rollback/commit/exact historical receipt and duplicate constraint',flush=True)
            # Exact immutable backup bytes separate source kinds, protected from runtime.
            originals={'v1_raw':b'{"legacy":true}\n','v2_snapshot_raw':b'{"v2":2}\n','v2_receipts_raw':b'[]\n'}
            for kind,blob in originals.items():
                f.sql(f"BEGIN; SET LOCAL ROLE mv_sf1_owner; INSERT INTO mv_sf1.migration_backup(owner_id,world_id,generation,source_kind,source_revision,source_key,source_format,source_raw,source_hash) VALUES ({q(A)},{q(W)},1,{q(kind)},0,{q(kind)},'json',decode({q(blob.hex())},'hex'),decode({q(hashlib.sha256(blob).hexdigest())},'hex')); COMMIT;")
            rows=f.sql(f"SELECT source_kind||':'||encode(source_raw,'hex')||':'||encode(source_hash,'hex') FROM mv_sf1.migration_backup WHERE owner_id={q(A)} ORDER BY source_kind;").splitlines()
            want=sorted(f'{k}:{v.hex()}:{hashlib.sha256(v).hexdigest()}' for k,v in originals.items());assert rows==want
            f.sql(f.scope('SELECT * FROM mv_sf1.migration_backup;'),expect_failure=True)
            f.sql(f.scope('DELETE FROM mv_sf1.command_event;'),expect_failure=True)
            print('PASS native distinct raw backup bytes/SHA and runtime access/receipt deletion denial',flush=True)
            print('NATIVE_DATABASE_FIXTURE_PASS: not actual Edge JWT, constant-time proof, production reducer, live pool or device proof.',flush=True)
        finally:f.stop()
    return 0
if __name__=='__main__':
    try:sys.exit(main())
    except (Exception,KeyboardInterrupt) as e:print('FAIL_OR_BLOCKED:',str(e),file=sys.stderr);sys.exit(1)
