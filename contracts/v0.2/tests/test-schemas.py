import copy,json
from pathlib import Path
from jsonschema import Draft202012Validator
root=Path(__file__).resolve().parents[1]
read=lambda p:json.loads((root/p).read_text())
checks={}
for name in ('world-v2','command','receipt'):
 s=read(f'schemas/{name}.schema.json');Draft202012Validator.check_schema(s);checks[name]=Draft202012Validator(s)
world=read('fixtures/expected-migrated-v2.json')
assert checks['world-v2'].is_valid(world)
for key,val in [('schemaVersion',3),('tick',-1),('seed',0),('storageRevision',1.5)]:
 x=copy.deepcopy(world);x[key]=val;assert not checks['world-v2'].is_valid(x)
x=copy.deepcopy(world);x['modules']['agriculture']['data']['plots']['3,3']['growthTicks']=241;assert not checks['world-v2'].is_valid(x)
x=copy.deepcopy(world);x['modules']['agriculture']['data']['inventory']['wheat']=-1;assert not checks['world-v2'].is_valid(x)
x=copy.deepcopy(world);x['modules']['agriculture']['data']['plots']['7,5']['watered']=True;assert not checks['world-v2'].is_valid(x)
base={'id':'cmd-001','worldId':'agriculture','actorId':'owner-local','type':'agriculture/buy-seeds','payload':{'quantity':5},'expectedCommandRevision':0}
assert checks['command'].is_valid(base)
for q in [-5,0,1,5.5]:
 x=copy.deepcopy(base);x['payload']['quantity']=q;assert not checks['command'].is_valid(x)
x=copy.deepcopy(base);x['type']='core/move';x['payload']={'x':1.5,'z':100};assert not checks['command'].is_valid(x)
x=copy.deepcopy(base);x['type']='agriculture/harvest';x['payload']={'tileId':'99,99'};assert not checks['command'].is_valid(x)
r={'commandId':'cmd-001','status':'accepted','appliedTick':1,'commandRevision':1}
assert checks['receipt'].is_valid(r)
r['errorCode']='CONFLICT';assert not checks['receipt'].is_valid(r)
r['status']='rejected';assert checks['receipt'].is_valid(r)
del r['errorCode'];assert not checks['receipt'].is_valid(r)
print('PASS three Draft2020-12 schemas and exact fixture; negative/future version, bad position/tile, negative inventory, invalid quantities, and receipt status/error invariants.')
