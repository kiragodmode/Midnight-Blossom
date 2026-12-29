import fs from 'node:fs';import assert from 'node:assert/strict';import {validateSchema} from './pinned-wire-validation.mjs';
const rows=JSON.parse(fs.readFileSync(0,'utf8'));assert.ok(rows.length>0);
for(const [name,x,expected,label] of rows)assert.equal(validateSchema(name,x),expected,name+' '+label);
console.log('PASS '+rows.length+' schema outcomes against Python Draft202012Validator');
