import assert from 'node:assert/strict';
import fs from 'node:fs';
import {migrateV1,canonical,move1,rng,topo} from '../schema.mjs';
const read=n=>fs.readFileSync(new URL('../fixtures/'+n,import.meta.url),'utf8');
const raw=read('legacy-populated-v1.json'), old=JSON.parse(raw);
const migrated=migrateV1(old), expected=JSON.parse(read('expected-migrated-v2.json'));
assert.deepEqual(migrated,expected);
assert.equal(migrated.tick,246);
assert.deepEqual(migrated.modules.core.data.positions,{Ren:{x:2125,z:7375},Calla:{x:4235,z:8100}});
assert.deepEqual(migrated.modules.agriculture.data.inventory,{wheat_seed:6,wheat:9});
assert.equal(migrated.modules.agriculture.data.economy.coins,517);
assert.equal(migrated.modules.agriculture.data.plots['3,3'].growthTicks,142);
assert.equal(migrated.modules.agriculture.data.plots['4,3'].growthTicks,240);
assert.equal(migrated.modules.agriculture.data.harvests,4);
assert.deepEqual(old,JSON.parse(raw));
for(const invalid of [{...old,version:2},{...old,cash:-1},{...old,tick:Infinity},{...old,seeds:0.1}])assert.throws(()=>migrateV1(invalid));
assert.equal(canonical({z:2,a:{c:0,b:1}}),'{"a":{"b":1,"c":0},"z":2}');
assert.throws(()=>canonical(NaN));
assert.deepEqual(move1({x:0,z:0},{x:1000,z:1000}),{x:95,z:95});
assert.deepEqual(move1({x:200,z:100},{x:100,z:100}),{x:100,z:100});
assert.deepEqual(move1({x:1000,z:1000},{x:0,z:0}),{x:905,z:905});
assert.equal(rng(1),270369);assert.equal(rng(270369),67634689);
const mods=[
 {id:'core',version:'1',apiVersion:'0.2',dependencies:{}},
 {id:'agriculture',version:'1',apiVersion:'0.2',dependencies:{core:'1'}},
 {id:'interface',version:'1',apiVersion:'0.2',dependencies:{core:'1',agriculture:'1'}},
 {id:'visuals',version:'1',apiVersion:'0.2',dependencies:{core:'1'}},
 {id:'cloud',version:'1',apiVersion:'0.2',dependencies:{core:'1'}},
 {id:'testing',version:'1',apiVersion:'0.2',dependencies:{core:'1'}}
];
const order=['core','agriculture','cloud','interface','testing','visuals'];
let seed=1;for(let j=0;j<100;j++){let list=[...mods];for(let i=list.length-1;i>0;i--){seed=rng(seed);let k=seed%(i+1);[list[i],list[k]]=[list[k],list[i]];}assert.deepEqual(topo(list),order);}
assert.throws(()=>topo([...mods,mods[0]]));assert.throws(()=>topo(mods.slice(1)));
assert.throws(()=>topo([{...mods[0],dependencies:{core:'1'}}]));
console.log('PASS exact v1 fixture (manual expected fields + raw untouched), invalid saves, canonical fingerprint, integer movement, seeded PRNG and 100 shuffled topology runs with invalid/duplicate/missing/cycle rejection.');
