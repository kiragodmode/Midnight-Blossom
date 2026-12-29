from pathlib import Path
import argparse, json, hashlib
p=argparse.ArgumentParser()
p.add_argument('--baseline',required=True,type=Path);p.add_argument('--out',required=True,type=Path)
p.add_argument('--config',type=Path,help='JSON {url,key}; only publishable sb_publishable key; omit for disconnected build')
a=p.parse_args()
root=Path(__file__).parent
s=a.baseline.read_text()
if hashlib.sha256(a.baseline.read_bytes()).hexdigest()!='0c865b2f280337bb01eaecc15c9a43be6718dba3bdcb004e563b30922c2188b0':
 raise ValueError('Unexpected baseline; do not blindly apply patch')
config=json.loads(a.config.read_text()) if a.config else {}
assert set(config)<= {'url','key'}
if config:
 import re
 assert re.fullmatch(r'https://[a-z0-9.-]+(?::[0-9]+)?',config['url'])
 assert re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]+',config['key'])
def sub(old,new):
 global s
 assert s.count(old)==1,old[:50]
 s=s.replace(old,new,1)
sub('AGRICULTURE · EARLY BUILD','AGRICULTURE 0.0.3 · EXPERIMENTAL')
sub('MINIVERSE / 0.0.1 <span>· Offline prototype</span>','MINIVERSE / 0.0.3 <span>· Experimental / private login</span>')
sub('MiniVerse 0.0.1</h2><p>Prototype · 29 December 2026','MiniVerse Agriculture 0.0.3</h2><p>Experimental · Private login and save sync · 29 December 2026')
sub('Your world is saved on this device. Ren and Calla are temporary stylised stand-ins. Multiplayer, cloud saves, livestock and machinery are not implemented.','Your account stores progress locally and syncs it to your private cloud save. Changes: browser login transport compatibility, clearer connection errors, owner login, revision-checked cloud sync, offline recovery and backup export. Same-tab reload can remember the active account when enabled. Multiplayer, livestock and machinery are not implemented. Ren and Calla remain temporary stylised stand-ins. Reload this page to receive new releases.')
sub('<button id="resetFarm">Reset farm progress</button>','')
sub(';$("resetFarm").onclick=()=>{if(!confirm("Reset all local farm progress?"))return;state=fresh();Object.assign(people.Ren,state.positions.Ren);Object.assign(people.Calla,state.positions.Calla);target=null;update();save();$("modal").hidden=true}', '')
sub('</style></head>',(root/'src/cloud/login-ui.css').read_text()+'</style></head>')
sub('</aside>','<div class="mv-account"><strong>Private cloud account</strong><p id="mvStatus" role="status">Sign in required</p><button id="mvSync">Sync now</button><button id="mvExport">Export backup</button><button id="mvLogout">Sign out</button></div></aside>')
sub('<script>','<script>window.MINIVERSE_PUBLIC_CONFIG='+json.dumps(config,separators=(',',':'))+';\n'+(root/'src/cloud/storage.js').read_text()+'</script>\n'+(root/'src/cloud/login-ui.html').read_text()+'\n<script>')
sub('let state;try{const s=JSON.parse(localStorage.getItem(KEY));state=s&&s.version===VERSION&&s.plots&&s.positions?s:fresh()}catch{state=fresh()}','let state=fresh(),mvController=null;')
sub('function save(){try{state.positions={Ren:{...people.Ren},Calla:{...people.Calla}};localStorage.setItem(KEY,JSON.stringify(state));$("saveText").textContent="Saved locally"}catch{$("saveText").textContent="Save unavailable"}}','function save(){try{state.positions={Ren:{...people.Ren},Calla:{...people.Calla}};if(mvController?.active)mvController.update(state)}catch{$("saveText").textContent="Save unavailable; export backup"}}')
sub('function loop(now){let dt=', 'function loop(now){if(!mvController?.active||mvController.conflict){last=now;requestAnimationFrame(loop);return;}let dt=')
sub('addEventListener("pagehide",save);update();requestAnimationFrame(loop);',(root/'src/cloud/login-ui.js').read_text()+'\naddEventListener("pagehide",save);update();requestAnimationFrame(loop);')
a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(s)
print(a.out,a.out.stat().st_size,hashlib.sha256(a.out.read_bytes()).hexdigest())
