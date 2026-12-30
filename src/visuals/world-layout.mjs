// Candidate only: independent map-content contract, NOT the live v0.2.1 wire contract.
export const MAP_VERSION='mv-expansion-candidate-1.1';
export const WIDTH=24,HEIGHT=24,LEGACY_WIDTH=12,SUBUNITS=1000;
export const REGIONS=Object.freeze([
  Object.freeze({id:'starter-farm',label:'Starter Farm',x:0,z:0,width:12,height:12}),
  Object.freeze({id:'pinewood',label:'Pinewood Forest',x:12,z:0,width:12,height:12}),
  Object.freeze({id:'market-village',label:'Market Village',x:0,z:12,width:12,height:12}),
  Object.freeze({id:'silverlake',label:'Silverlake',x:12,z:12,width:12,height:12})
]);
const feature=(id,kind,label,x,z,interaction)=>Object.freeze({id,kind,label,x,z,interaction});
export const FEATURES=Object.freeze([
 feature('farm-starter','farm','Starter crop plots',5,4,'existing-farming'),
 feature('forest-timber-north','resource','Timber grove',16,3,'gather-wood'),
 feature('forest-timber-east','resource','Timber grove east',21,4,'gather-wood'),
 feature('forest-forage','resource','Wild berry patch',20,9,'forage'),
 feature('market-stall','service','Market stall',3,16,'trade'),
 feature('tool-workshop','service','Tool workshop',8,16,'upgrade-tool'),
 feature('seed-nursery','service','Seed nursery',4,21,'buy-seeds'),
 feature('lake-dock-west','activity','Fishing dock',16,18,'fish'),
 feature('lake-dock-south','activity','Fishing spot',20,22,'fish'),
 feature('lake-picnic','landmark','Lakeside picnic',22,14,'rest')
]);
export function validTile(x,z){return Number.isInteger(x)&&Number.isInteger(z)&&x>=0&&x<WIDTH&&z>=0&&z<HEIGHT;}
export function regionAt(x,z){return validTile(x,z)?REGIONS[(z>=12?2:0)+(x>=12?1:0)]:null;}
export function legacyPlot(x,z){return Number.isInteger(x)&&Number.isInteger(z)&&x>=3&&x<=8&&z>=3&&z<=5;}
// Deterministic terrain, no random or persistence dependencies. The existing
// starter-farm cells retain walkability and the exact 18 canonical plot IDs.
export function terrainAt(x,z){
 const r=regionAt(x,z);if(!r)return null;
 if(r.id==='starter-farm')return legacyPlot(x,z)?'farm-plot':'starter-ground';
 // v0.2.1 permits integer subunit positions exactly at x/z=12000.
 // Those legacy boundary positions map onto tile index 12, so retain a
 // passable one-tile safety seam instead of stranding an existing save.
 if((x===12&&z<=12)||(z===12&&x<=12))return 'path';
 // Four region entry lanes, including x/z=6/18, preserve cross-zone routes.
 if(x===6||z===6||x===18||z===18)return 'path';
 if(r.id==='silverlake'&&x>=17&&x<=22&&z>=16&&z<=21&&x!==18&&z!==18)return 'water';
 if(r.id==='pinewood')return (x+2*z)%5===0?'forest-tree':'forest-floor';
 if(r.id==='market-village')return x>=2&&x<=9&&z>=14&&z<=22?'village-square':'meadow';
 return 'shore';
}
const blocked=new Set(['water','forest-tree']);
export function isWalkable(x,z){const t=terrainAt(x,z);return t!==null&&!blocked.has(t);}
export function tileId(x,z){return validTile(x,z)?`${x},${z}`:null;}
export function tileCenter(x,z){return validTile(x,z)?Object.freeze({x:x*SUBUNITS+SUBUNITS/2,z:z*SUBUNITS+SUBUNITS/2}):null;}
export function tiles(){return Array.from({length:WIDTH*HEIGHT},(_,i)=>{const x=i%WIDTH,z=Math.floor(i/WIDTH);return {x,z,id:tileId(x,z),region:regionAt(x,z).id,terrain:terrainAt(x,z),walkable:isWalkable(x,z)};});}
const key=(x,z)=>`${x},${z}`;
// Stable cardinal route order; bounded BFS for this content candidate only.
export function pathBetween(from,to){
 if(!from||!to||!isWalkable(from.x,from.z)||!isWalkable(to.x,to.z))return null;
 const a=key(from.x,from.z),b=key(to.x,to.z),queue=[{x:from.x,z:from.z}],parents=new Map([[a,null]]);
 for(let head=0;head<queue.length;head++){
  const p=queue[head],k=key(p.x,p.z);if(k===b){const path=[];for(let n=k;n!==null;n=parents.get(n)){const [x,z]=n.split(',').map(Number);path.push({x,z});}return path.reverse();}
  for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]]){const x=p.x+dx,z=p.z+dz,n=key(x,z);if(isWalkable(x,z)&&!parents.has(n)){parents.set(n,k);queue.push({x,z});}}
 }return null;
}
// Features specify discovery and adjacency only. Actual rewards/recipes and
// authority belong to the future versioned gameplay module, never this map.
export function featureAt(x,z){return FEATURES.find(f=>f.x===x&&f.z===z)??null;}
export function canInteract(position,id){const f=FEATURES.find(x=>x.id===id);return !!f&&!!position&&isWalkable(position.x,position.z)&&Math.abs(position.x-f.x)+Math.abs(position.z-f.z)<=1;}
export function exportLayout(){return {mapVersion:MAP_VERSION,width:WIDTH,height:HEIGHT,legacyWidth:LEGACY_WIDTH,subunits:SUBUNITS,regions:REGIONS,features:FEATURES,tiles:tiles()};}
