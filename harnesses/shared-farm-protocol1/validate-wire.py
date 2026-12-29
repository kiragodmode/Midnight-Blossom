"""Validate model wire traces against exact copied owner-ratified v0.2.1 JSON schemas."""
import json
from pathlib import Path
from jsonschema import Draft202012Validator
root=Path(__file__).resolve().parent
def validator(name):
 s=json.loads((root/'schemas'/f'{name}.schema.json').read_text())
 Draft202012Validator.check_schema(s)
 return Draft202012Validator(s)
req,control,command,sync=(validator(x) for x in ('shared-request','control-result','command-result','sync-result'))
traces=json.loads((root/'WIRE-TRANSCRIPTS.json').read_text())
counts={'valid_requests':0,'invalid_requests_expected':0,'control_responses':0,'command_or_transport_responses':0,'sync_responses':0}
for i,t in enumerate(traces):
 errors=list(req.iter_errors(t['request']))
 if t['validRequest']:
  if errors:raise AssertionError((i,t['request'],str(errors[0])))
  counts['valid_requests']+=1
 else:
  if not errors:raise AssertionError((i,'fixture expected invalid request',t['request']))
  counts['invalid_requests_expected']+=1
 r=t['response'];kind=r.get('kind')
 if kind in ['snapshot','events']:v=sync;k='sync_responses'
 elif 'slots' in r:v=control;k='control_responses'
 else:v=command;k='command_or_transport_responses'
 errors=list(v.iter_errors(r))
 if errors:raise AssertionError((i,t['request'],r,str(errors[0])))
 counts[k]+=1
print('PASS: normative Shared Farm Protocol1 wire schema validation',json.dumps(counts,sort_keys=True),'total',len(traces))
