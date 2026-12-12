import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-control-discovery-native-corpus.mjs <native-trial-directory>');
import { createNativeControlInspector } from '../src/core/native-control-discovery.ts';
import { findSavedControlSnapshots } from '../src/core/control-discovery.ts';
const names = ['Conquest_Baseline.gil','Control_A.gil','Control_B.gil','Edited_A.gil','Edited_B.gil','Native_Trial_Control_A.gil','Native_Trial_Control_B.gil','Native_Trial_Edited_A(2).gil','Native_Trial_Edited_B(1).gil','MiliSync_Native_Combined_Diagnostic.gil','MiliSync_Native_Combined_Diagnostic Re-Export.gil'];
const bytes = new Map(names.map(name => [name, new Uint8Array(readFileSync(join(directory,name)))]));
const hash = input => createHash('sha256').update(input).digest('hex');
const hashes = new Map(names.map(name=>[name,hash(bytes.get(name))]));
const revisions = names.map(revisionId=>({revisionId,contentHash:hashes.get(revisionId),byteLength:bytes.get(revisionId).length}));
async function search(local,incoming){
  const inspect=createNativeControlInspector(bytes.get(names[0]),bytes.get(local),bytes.get(incoming));
  return findSavedControlSnapshots(revisions,{baseline:names[0],local,incoming},async name=>bytes.get(name).slice(),async candidate=>inspect(candidate));
}
const original=await search('Edited_A.gil','Edited_B.gil');
console.log('Original native controls',JSON.stringify(original));
assert.deepEqual(original.local,['Control_A.gil']);assert.deepEqual(original.incoming,['Control_B.gil']);
const latest=await search('Native_Trial_Edited_A(2).gil','Native_Trial_Edited_B(1).gil');
console.log('Latest native controls',JSON.stringify(latest));
assert.deepEqual(latest.local,[]);assert.deepEqual(latest.incoming,['Native_Trial_Control_B.gil']);
for(const name of names)assert.equal(hash(readFileSync(join(directory,name))),hashes.get(name));
console.log(JSON.stringify({status:'passed',files:names.length,unchanged:true,original,latest}));
