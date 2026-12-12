import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { groupUiContentEdits } from '../src/core/ui-content-grouping.ts';
import { inspectLinkedUiControlGroups } from '../src/core/ui-linked-control-groups.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-linked-ui-native-corpus.mjs <native-trial-directory>');
const files=['Conquest_Baseline.gil','Native_Trial_Control_A.gil','Native_Trial_Control_B.gil','Native_Trial_Edited_A.gil','Native_Trial_Edited_B.gil','Native_Trial_Edited_A(2).gil','Native_Trial_Edited_B(1).gil','MiliSync_Native_Combined_Diagnostic.gil','MiliSync_Native_Combined_Diagnostic Re-Export.gil'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const loaded=new Map(files.map(name=>[name,new Uint8Array(readFileSync(join(directory,name)))]));
const before=new Map([...loaded].map(([name,bytes])=>[name,hash(bytes)]));
function fields(field) { return parseWireMessage(field.value); }
function single(parts,number) { const matches=parts.filter(part=>part.fieldNumber===number); assert.equal(matches.length,1); return matches[0]; }
function integer(parts,number) { const matches=parts.filter(part=>part.fieldNumber===number);return matches.length===1&&matches[0].wireType===0?readUnsignedValue(matches[0]):undefined; }
function inventory(bytes){
 const container=readContainer(bytes), roots=parseWireMessage(container.payload), root=single(roots,9), nodes=fields(root), sites=new Map();
 for(const [ordinal,node] of nodes.entries()){
  if(node.fieldNumber!==502)continue;
  const parts=fields(node), nodeIdentity=String(integer(parts,501));
  const slots=parts.filter(part=>part.fieldNumber===505).filter(part=>integer(fields(part),501)===9n&&integer(fields(part),502)===25n);
  if(slots.length!==1)continue;
  const slot=slots[0],slotParts=fields(slot),details=single(slotParts,503),detailParts=fields(details),payload=single(detailParts,19),payloadParts=fields(payload);
  for(const [kind,number] of [['text',505],['font-size',502]]){
   const property=single(payloadParts,number),identity=JSON.stringify(['ui-content',nodeIdentity,kind]);
   sites.set(identity,{identity,nodeIdentity,kind,encoded:property.encoded.slice(),path:[ordinal,parts.indexOf(slot),slotParts.indexOf(details),detailParts.indexOf(payload),payloadParts.indexOf(property)]});
  }
 }
 return {container,roots,root,sites};
}
const snapshots=new Map([...loaded].map(([name,bytes])=>[name,inventory(bytes)]));
const base=snapshots.get(files[0]),groupInventory=inspectLinkedUiControlGroups(loaded.get(files[0]));
for(const bytes of loaded.values())assert.deepEqual(inspectLinkedUiControlGroups(bytes),groupInventory);
const groups=groupInventory.groups;
const textGroups=groups.filter(group=>group.memberIdentities.every(identity=>base.sites.has(JSON.stringify(['ui-content',identity,'text']))));
assert.equal(textGroups.length,1);assert.equal(textGroups[0].memberIdentities.length,2);
function edits(name){
 const edited=snapshots.get(name);assert.equal(edited.sites.size,base.sites.size);
 return new Map([...base.sites].flatMap(([identity,original])=>{const next=edited.sites.get(identity);assert.ok(next);assert.deepEqual(next.path,original.path);return bytesEqual(original.encoded,next.encoded)?[]:[[identity,{original,edited:next}]]}));
}
function rootWithEdits(changes){
 const tree=new Map();
 for(const edit of changes){let current=tree;const path=edit.original.path;for(const ordinal of path.slice(0,-1)){if(!current.has(ordinal))current.set(ordinal,new Map());current=current.get(ordinal);}assert.ok(!current.has(path.at(-1)));current.set(path.at(-1),edit.edited.encoded);}
 function rewrite(field,level){return replaceLengthDelimitedPayload(field,concatenateBytes(fields(field).map((child,ordinal)=>{const value=level.get(ordinal);return value===undefined?child.encoded:value instanceof Map?rewrite(child,value):value;})));}
 return rewrite(base.root,tree);
}
const first=edits(files[3]),second=edits(files[4]);assert.equal(first.size,2);assert.equal(second.size,2);
const competing=groupUiContentEdits(first,second,groups);assert.equal(competing.length,1);assert.equal(competing[0].linkedControlCount,2);
assert.ok(!bytesEqual(competing[0].local[0].edited.encoded,competing[0].incoming[0].edited.encoded));
assert.ok(bytesEqual(rootWithEdits(competing[0].local),snapshots.get(files[3]).root.encoded));
assert.ok(bytesEqual(rootWithEdits(competing[0].incoming),snapshots.get(files[4]).root.encoded));
assert.ok(bytesEqual(rootWithEdits([]),base.root.encoded));
const local=edits(files[5]),incoming=edits(files[6]);assert.equal(local.size,2);assert.equal(incoming.size,2);
for(const [one,two] of [[local,incoming],[incoming,local]]){
 const units=groupUiContentEdits(one,two,groups);assert.equal(units.length,2);assert.ok(units.every(unit=>unit.linkedControlCount===2&&(unit.local.length===0||unit.incoming.length===0)));
 const expected=rootWithEdits(units.flatMap(unit=>[...unit.local,...unit.incoming]));
 assert.ok(bytesEqual(expected,snapshots.get(files[7]).root.encoded));assert.ok(bytesEqual(expected,snapshots.get(files[8]).root.encoded));
}
assert.throws(()=>groupUiContentEdits(new Map([...local].slice(0,1)),incoming,groups),/Incomplete linked UI/);
assert.throws(()=>groupUiContentEdits(first,new Map([...second].slice(0,1)),groups),/Incomplete linked UI/);
for(const [name,original] of before)assert.equal(hash(new Uint8Array(readFileSync(join(directory,name)))),original);
console.log(JSON.stringify({inputFiles:files.length,unchanged:true,groups:groups.length,linkedTextGroups:textGroups.length,competingGroupDecisions:competing.length,baseLocalIncomingUiRootsExact:true,complementaryGroupDecisions:2,contributorOrders:2,acceptedDiagnosticUiRootExact:true,returnedUiRootExact:true,partialBranchesRefused:2,method:'Independent direct wire inspection and replacement; production grouping helper only.'},null,2));
