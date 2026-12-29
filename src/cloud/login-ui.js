/* Requires baseline game bindings fresh(), update(), people, state, target and the controller module. */
const mvDialogs={
  gate:document.getElementById("mvLogin"), conflict:document.getElementById("mvConflict"),
  error:document.getElementById("mvError"), status:document.getElementById("mvStatus")
};
function mvApply(snapshot){
 state=MiniVerseCloud.validateV1(snapshot);
 Object.assign(people.Ren,state.positions.Ren);Object.assign(people.Calla,state.positions.Calla);
 target=null;update();
}
function mvStatus(message){mvDialogs.status.textContent=message;$("saveText").textContent=message;}
function mvExport(){
 const snapshot=mvController?.backup();
 if(!snapshot)return;
 const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download="MiniVerse-farm-backup-"+new Date().toISOString().slice(0,10)+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const mvForm=document.getElementById("mvForm");
try {
 const cfg=window.MINIVERSE_PUBLIC_CONFIG;
 mvController=new MiniVerseCloud.Controller({
  api:new MiniVerseCloud.Api(cfg,globalThis.fetch,sessionStorage),storage:localStorage,fresh,onState:mvApply,onStatus:mvStatus,
  onConflict:()=>{mvDialogs.conflict.hidden=false;}
 });
 const legacyAvailable=!!localStorage.getItem(MiniVerseCloud.legacyKey);
 $("mvImportRow").hidden=!legacyAvailable;$("mvImport").checked=legacyAvailable;
 mvForm.addEventListener("submit",async e=>{
  e.preventDefault();const email=$("mvEmail").value.trim(),pw=$("mvPassword").value;
  $("mvPassword").value="";$("mvSubmit").disabled=true;mvDialogs.error.textContent="Connecting…";
  try{await mvController.login(email,pw,$("mvImport").checked,$("mvRemember").checked);$("mvEmail").value="";$("mvImport").checked=false;mvDialogs.gate.hidden=true;mvDialogs.error.textContent="";}
  catch(err){mvDialogs.error.textContent=err.status===400||err.status===401?"Unable to sign in. Check your account details.":(err.message||"Unable to connect.");}
  finally{$("mvSubmit").disabled=false;}
 });
 $("mvSync").onclick=async()=>{await mvController.flush();};
 $("mvExport").onclick=$("mvConflictExport").onclick=mvExport;
 $("mvCloudChoice").onclick=async()=>{
  if(!confirm("Load the cloud version? Your local conflict will be retained as a local backup. Export it first if you want a separate file."))return;
  try{await mvController.useCloud();mvDialogs.conflict.hidden=true;}
  catch(err){$("mvConflictError").textContent=err.message;}
 };
 async function signout(){
  save();try{await mvController.logout();mvDialogs.gate.hidden=false;mvDialogs.conflict.hidden=true;mvDialogs.error.textContent="Signed out. Pending local progress is retained under your account.";}
  catch(err){mvStatus(err.message);}
 }
 $("mvLogout").onclick=$("mvConflictLogout").onclick=signout;
 // On a same-tab reload, revalidate the saved token with Auth before exposing progress.
 $("mvSubmit").disabled=true;
 mvController.resume().then(restored=>{
  if(restored){mvDialogs.gate.hidden=true;mvDialogs.error.textContent="";}
 }).catch(()=>{mvDialogs.error.textContent="Unable to resume the session. Sign in to continue."})
 .finally(()=>{$("mvSubmit").disabled=false;});
 window.addEventListener("online",()=>{if(mvController.active)void mvController.flush()});
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"&&mvController.active){save();void mvController.flush();}});
} catch(err) {
 $("mvSubmit").disabled=true;mvDialogs.error.textContent="Private login is not configured. Your previous local save has not been modified.";
}
