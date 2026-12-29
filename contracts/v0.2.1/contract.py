import copy,hashlib,json,pathlib,sys
from jsonschema import Draft202012Validator as V
BASE=pathlib.Path(sys.argv[1]); PINS={'schemas/world-v2.schema.json':'28d45c758503cd2610d50c56f5f76632999f99272726b265249e2806da197b42','schemas/command.schema.json':'04aab576435a8f8db89422b5b0fa480f774832076bde8dfa85895c7777e3a230','schemas/receipt.schema.json':'56b3d699c2f9b5e2f3bef3fca9f9ad6365974a5b336954a4bfaa5503cfd65a18','fixtures/expected-migrated-v2.json':'ad3c69b60fa89827a2501a02f2fafc40ee211a273e5e6ab618a145640cea4831'}
def load(p):
 b=(BASE/p).read_bytes();assert hashlib.sha256(b).hexdigest()==PINS[p],p;return json.loads(b)
old=load('schemas/world-v2.schema.json');world=copy.deepcopy(old);world['title']='MiniVerse envelope2 / Core namespace2 (contract0.2.1)';core=world['properties']['modules']['properties']['core']['properties'];core['version']={'const':2};d=core['data'];del d['properties']['activeCharacter'];d['required'].remove('activeCharacter')
for k in ('positions','movementTargets'):
 p=d['properties'][k];p['properties']={name.lower():value for name,value in p['properties'].items()};p['required']=[x.lower() for x in p['required']]
cmd=load('schemas/command.schema.json');cmd.pop('$schema');cmd['properties']['actorId']={'enum':['ren','calla']};cmd['properties']['type']['enum'].remove('core/select-character');cmd['allOf']=[x for x in cmd['allOf'] if x['if']['properties']['type']['const']!='core/select-character'];receipt=load('schemas/receipt.schema.json');receipt.pop('$schema')
ID={'type':'string','minLength':1,'maxLength':64,'pattern':'^[A-Za-z0-9_-]+$'};N={'type':'integer','minimum':0,'maximum':9007199254740991};D={'type':'string','pattern':'^(0|[1-9][0-9]{0,18})$','description':'Canonical decimal string; server additionally enforces bigint <=9223372036854775807.'};CHR={'enum':['ren','calla']}
SLOT={'enum':[0,1]}
def obj(props,optional=()):return {'type':'object','properties':props,'required':[k for k in props if k not in optional],'additionalProperties':False}
def op(name,props,optional=()):return obj({'op':{'const':name},'protocolVersion':{'const':1},**props},optional)
S={'playSessionId':ID};G={**S,'worldGeneration':D};L={**G,'leaseEpoch':D};LS={**L,'slot':SLOT}
request={'$schema':'https://json-schema.org/draft/2020-12/schema','title':'Shared Farm 1 requests','oneOf':[op('session/open',{'worldId':ID,'requestId':ID}),op('character/available',G),op('character/claim',{**G,'slot':SLOT,'requestId':ID}),op('character/heartbeat',LS),op('character/release',{**LS,'requestId':ID}),op('character/resume',LS),op('world/command',{**L,'clientSequence':N,'command':cmd}),op('world/sync',{**G,'afterEventSequence':N}),op('world/receipt',{**G,'commandId':ID})]}
result={'$schema':'https://json-schema.org/draft/2020-12/schema','title':'Shared Farm 1 command result','oneOf':[obj({'kind':{'enum':['committed','duplicate']},'protocolVersion':{'const':1},'worldGeneration':D,'receipt':receipt,'eventSequence':N,'storageRevision':N}),*[obj({'kind':{'const':k},'protocolVersion':{'const':1},'worldGeneration':D,'code':{'enum':codes}}) for k,codes in [('conflict',['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE','STALE_WORLD_GENERATION','COMMAND_ID_REUSE','STALE_CLIENT_SEQUENCE','REQUEST_ID_REUSE','STALE_REVISION']),('retryable',['TEMPORARY_UNAVAILABLE','TRANSACTION_ABORTED','TIMEOUT','AUTHORITY_BUSY']),('fatal',['UNAUTHORIZED','INCOMPATIBLE_VERSION','INVALID_PAYLOAD','WORLD_HELD'])]]]}
def migrate(snapshot):
 V(old).validate(snapshot);out=copy.deepcopy(snapshot);c=out['modules']['core'];d=c['data'];c['version']=2;del d['activeCharacter']
 for k in ('positions','movementTargets'):d[k]={name.lower():p for name,p in d[k].items()}
 V(world).validate(out);return out
fixture=load('fixtures/expected-migrated-v2.json');fixture['modules']['core']['data']['movementTargets']={'Ren':{'x':2400,'z':7375},'Calla':{'x':4505,'z':8100}};expected=migrate(fixture)
for s in (old,world,request,result):V.check_schema(s)
envelope={'op':'world/command','protocolVersion':1,'playSessionId':'deviceA','worldGeneration':'1','leaseEpoch':'2','clientSequence':1,'command':{'id':'cmd1','worldId':'agriculture','actorId':'ren','type':'core/move','payload':{'x':2400,'z':7375},'expectedCommandRevision':0}}
r={'kind':'committed','protocolVersion':1,'worldGeneration':'1','receipt':{'commandId':'cmd1','status':'accepted','appliedTick':246,'commandRevision':1},'eventSequence':1,'storageRevision':1}
assert V(request).is_valid(envelope) and V(result).is_valid(r);assert not V(old).is_valid(expected) and not V(world).is_valid(fixture)
def target_tick(anchor_tick,anchor_ms,now_ms,active_until_ms):return anchor_tick+max(0,min(now_ms,active_until_ms)-anchor_ms)//50
def bounded_next_tick(current,anchor_tick,anchor_ms,now_ms,active_until_ms,batch=100):
 assert 1<=batch<=100;return max(current,min(current+batch,target_tick(anchor_tick,anchor_ms,now_ms,active_until_ms)))
assert [target_tick(246,1000,n,31000) for n in (1000,1049,1050,999999)]==[246,246,247,846]
assert bounded_next_tick(246,246,1000,999999,31000)==346 and bounded_next_tick(846,246,1000,999999,31000)==846
assert target_tick(846,2000000,2000000,2030000)==846 and target_tick(846,2000000,2000050,2030000)==847
assert expected['schemaVersion']==2 and expected['modules']['core']['version']==2
assert expected['modules']['core']['data']['positions']=={'ren':{'x':2125,'z':7375},'calla':{'x':4235,'z':8100}}
assert expected['modules']['core']['data']['movementTargets']=={'ren':{'x':2400,'z':7375},'calla':{'x':4505,'z':8100}}
assert expected['modules']['agriculture']==fixture['modules']['agriculture'] and all(expected[k]==fixture[k] for k in expected if k!='modules')
bad=copy.deepcopy(expected);bad['modules']['core']['data']['activeCharacter']='ren';assert not V(world).is_valid(bad)
bad=copy.deepcopy(expected);bad['modules']['core']['data']['positions']['third']={'x':1,'z':1};assert not V(world).is_valid(bad)
for patch in [{'leaseEpoch':2},{'worldGeneration':'01'},{'protocolVersion':2},{'extra':True}]:assert not V(request).is_valid({**envelope,**patch})
for patch in [{'actorId':'Ren'},{'actorId':'third'},{'type':'core/select-character','payload':{'character':'Ren'}},{'payload':{'x':2400,'z':7375,'character':'calla'}}]:assert not V(request).is_valid({**envelope,'command':{**envelope['command'],**patch}})
assert V(result).is_valid({**r,'kind':'duplicate'});assert not V(result).is_valid({**r,'kind':'retryable'});assert not V(result).is_valid({**r,'receipt':{**r['receipt'],'errorCode':'CONFLICT'}})
def active(s,now):return s['holder'] is not None and now<s['expires']
def valid(s,session,epoch,now):return active(s,now) and s['holder']==session and s['epoch']==epoch
def claim(slots,actor,session,now):
 s=slots[actor];other=slots['calla' if actor=='ren' else 'ren']
 if active(s,now) and s['holder']!=session:return 'CHARACTER_BUSY'
 if active(other,now) and other['holder']==session:return 'SESSION_ALREADY_CLAIMED'
 if active(s,now):return s['epoch']
 s.update(holder=session,epoch=s['epoch']+1,expires=now+30000);return s['epoch']
def renew(s,session,epoch,now):
 if not valid(s,session,epoch,now):return False
 s['expires']=now+30000;return True
def release(s,session,epoch,now):
 if not valid(s,session,epoch,now):return False
 s.update(holder=None,epoch=s['epoch']+1,expires=0);return True
slots={x:{'holder':None,'epoch':0,'expires':0} for x in ('ren','calla')}
assert claim(slots,'ren','a',0)==1 and claim(slots,'ren','b',0)=='CHARACTER_BUSY'
assert claim(slots,'calla','a',0)=='SESSION_ALREADY_CLAIMED' and claim(slots,'calla','b',0)==1
assert renew(slots['ren'],'a',1,10000) and slots['ren']['epoch']==1
assert not active(slots['calla'],30000) and not renew(slots['calla'],'b',1,30000)
assert claim(slots,'calla','c',30000)==2 and not release(slots['calla'],'b',1,30000) and valid(slots['calla'],'c',2,30000)
assert release(slots['calla'],'c',2,31000) and claim(slots,'calla','b',31000)==4
def slot_view(slot,actor):return obj({'slot':{'const':slot},'characterId':{'const':actor},'available':{'type':'boolean'},'ownedByThisSession':{'type':'boolean'}})
SLOTS={'type':'array','prefixItems':[slot_view(0,'ren'),slot_view(1,'calla')],'minItems':2,'maxItems':2,'items':False}
VIEW={'protocolVersion':{'const':1},**G,'serverTimeMs':N,'slots':SLOTS};LEASE_VIEW={**VIEW,'slot':SLOT,'leaseEpoch':D,'expiresAtServerMs':N}
control_result={'$schema':'https://json-schema.org/draft/2020-12/schema','title':'Shared Farm 1 control results','oneOf':[obj({'kind':{'enum':['opened','available','released']},**VIEW}),obj({'kind':{'enum':['claimed','renewed','resumed']},**LEASE_VIEW}),obj({'kind':{'const':'conflict'},**VIEW,'code':{'enum':['CHARACTER_BUSY','SESSION_ALREADY_CLAIMED','STALE_LEASE','STALE_WORLD_GENERATION','REQUEST_ID_REUSE']}})]}
clock=obj({'anchorTick':N,'anchorServerTimeMs':N,'running':{'type':'boolean'},'activeUntilMs':N,'simulationVersion':{'const':1}})
sha={'type':'string','pattern':'^[a-f0-9]{64}$'}
event=obj({'worldGeneration':D,'eventSequence':N,'appliedTick':N,'actorId':CHR,'command':cmd,'receipt':receipt})
sync_view={**VIEW,'eventSequence':N,'storageRevision':N,'clock':clock}
embedded_world=copy.deepcopy(world);embedded_world.pop('$schema')
sync_result={'$schema':'https://json-schema.org/draft/2020-12/schema','title':'Shared Farm 1 synchronization results','oneOf':[obj({'kind':{'const':'snapshot'},**sync_view,'snapshot':embedded_world,'checkpointHash':sha}),obj({'kind':{'const':'events'},**sync_view,'afterEventSequence':N,'currentTick':N,'events':{'type':'array','maxItems':1000,'items':event}})]}
claim_req={'op':'character/claim','protocolVersion':1,'playSessionId':'deviceA','worldGeneration':'1','slot':0,'requestId':'claim1'}
slot_views=[{'slot':0,'characterId':'ren','available':False,'ownedByThisSession':True},{'slot':1,'characterId':'calla','available':True,'ownedByThisSession':False}]
control={'kind':'claimed','protocolVersion':1,'playSessionId':'deviceA','worldGeneration':'1','serverTimeMs':1000,'slots':slot_views,'slot':0,'leaseEpoch':'2','expiresAtServerMs':31000}
V.check_schema(control_result);assert V(request).is_valid(claim_req);assert V(control_result).is_valid(control);assert not V(request).is_valid({**claim_req,'characterId':'ren'});assert not V(control_result).is_valid({**control,'slots':slot_views[:1]});assert not V(control_result).is_valid({**control,'slots':list(reversed(slot_views))})
for name in ('character/heartbeat','character/release','character/resume'):
 body={'op':name,'protocolVersion':1,'playSessionId':'deviceA','worldGeneration':'1','leaseEpoch':'2','slot':0}
 if name=='character/release':body['requestId']='release1'
 assert V(request).is_valid(body);bad={**body};del bad['slot'];assert not V(request).is_valid(bad)
event_fixture={'worldGeneration':'1','eventSequence':1,'appliedTick':246,'actorId':'ren','command':envelope['command'],'receipt':r['receipt']}
sync_fixture={'kind':'events','protocolVersion':1,'playSessionId':'deviceA','worldGeneration':'1','serverTimeMs':1050,'slots':slot_views,'eventSequence':1,'storageRevision':1,'clock':{'anchorTick':246,'anchorServerTimeMs':1000,'running':True,'activeUntilMs':31000,'simulationVersion':1},'afterEventSequence':0,'currentTick':247,'events':[event_fixture]}
V.check_schema(sync_result);assert V(sync_result).is_valid(sync_fixture);assert not V(sync_result).is_valid({**sync_fixture,'events':[dict(event_fixture,actorId='Ren')]})
art={'schemas/world-core2.schema.json':world,'schemas/shared-request.schema.json':request,'schemas/command-result.schema.json':result,'fixtures/v2-core1-targets.json':fixture,'fixtures/expected-core2.json':expected,'fixtures/shared-command.json':envelope,'fixtures/shared-receipt.json':r,'schemas/control-result.schema.json':control_result,'fixtures/claim-request.json':claim_req,'fixtures/claim-response.json':control,'schemas/sync-result.schema.json':sync_result,'fixtures/sync-events.json':sync_fixture}
for name,x in art.items():
 b=(json.dumps(x,indent=2,ensure_ascii=False)+'\n').encode();print(hashlib.sha256(b).hexdigest(),name)
 if len(sys.argv)==4 and sys.argv[2]=='--emit':
  out=pathlib.Path(sys.argv[3])/name;out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(b)
