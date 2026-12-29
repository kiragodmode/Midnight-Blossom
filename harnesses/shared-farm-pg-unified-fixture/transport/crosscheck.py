"""Compare exact pinned schemas to Python jsonschema Draft 2020-12."""
import json,pathlib,sys
from jsonschema import Draft202012Validator
root=pathlib.Path(__file__).resolve().parent
schemas={p.name.removesuffix('.schema.json'):Draft202012Validator(json.loads(p.read_text())) for p in (root/'fixtures').glob('*.json')}
cases=[]
for file in sys.argv[1:]:
 for i,row in enumerate(json.loads(pathlib.Path(file).read_text())):
  row=row.get('result',row)
  for n in ['command-result','control-result','sync-result']:
   for label,s in [('actual',row),('extra',{**row,'unrecognized':True}),('missing',{k:v for k,v in row.items() if k!='protocolVersion'})]:
    cases.append([n,s,schemas[n].is_valid(s),pathlib.Path(file).parent.name+'-'+str(i)+'-'+label])
json.dump(cases,sys.stdout,separators=(',',':'))
