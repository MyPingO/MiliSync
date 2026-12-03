// Exact private regression replay. This is not an ordinary merge admission path.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';

const sourceNames = Object.freeze({
  "base": "MiliSync_Independent_Base.gil",
  "control": "Native_Control.gil",
  "local": "Native_Local.gil",
  "incoming": "Native_Incoming.gil"
});
const inputHashes = Object.freeze({
  "base": "ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7",
  "control": "3d8b38979b631b4074875647df32b5d690a068edd204bf796a1e2f4d7e09bf92",
  "local": "a11df9a9390d80f6c3ee408d70e044a43161810419910d466f172250bca0aa7e",
  "incoming": "5227ad09fdf559b403a7d2b3bb74d840c9f953a8a82d5d6dfb9441533e561290"
});
const outputHashes = Object.freeze({
  "base/base": "96a8593d16527ab21c103a6d572d0b4f6307e3a2a213bc4a99dac3d89fca15e5",
  "base/local": "77b7f6bb981ed1a0ca50cbd0bc9b9b50344aabbaf5e52ce1bd64284bc1fad95b",
  "base/incoming": "2ff14af824a6345d26e76c93ef063f77ffd21a939c106b90c4e1477bd32e41f6",
  "local/base": "75eb6da5a2516fe457e9f3e82be7c4ca2362ce8cc73261f0758e27feec6f8cbc",
  "local/local": "13de2dab0e2547af8975ce557e3efa4c5ec2d2a216b67626034d7d69ab1b4077",
  "local/incoming": "4dab38ef52ff448d35cc580b8c39d848f869bae4e689441ff7f191234adbcf73",
  "incoming/base": "839f4edde897e002942a3b3b6c79e1f5b7e78f2e842beb0b93bcdd928a0db02f",
  "incoming/local": "c585bd827232b93683859255f3f68afd7017c3e8fa840271bb57f9792a3b46f8",
  "incoming/incoming": "a35278929f4a01cc21c8a301ac303f9e877e2b2f4065bb31c88fbdb2ec00135f"
});

function assert(condition,message){if(!condition)throw new Error(message);}

function equal(first,second){return first.length===second.length&&first.every((value,index)=>value===second[index]);}

function join(parts){const output=new Uint8Array(parts.reduce((total,part)=>total+part.length,0));let offset=0;for(const part of parts){output.set(part,offset);offset+=part.length;}return output;}

function encodeVarint(number){assert(Number.isSafeInteger(number)&&number>=0,"Invalid integer");const result=[];while(number>=128){result.push(number%128+128);number=Math.floor(number/128);}result.push(number);return Uint8Array.from(result);}

function readVarint(bytes,offset){let value=0n;for(let shift=0n;shift<70n;shift+=7n){assert(offset<bytes.length,"Truncated varint");const current=bytes[offset++];value|=BigInt(current&127)<<shift;if(current<128)return {value,end:offset};}throw new Error("Oversized varint");}

function fields(bytes){const result=[];let offset=0;while(offset<bytes.length){const start=offset;const key=readVarint(bytes,offset);offset=key.end;const tag=bytes.slice(start,offset);const number=Number(key.value>>3n),wire=Number(key.value&7n);let valueStart=offset;if(wire===0){offset=readVarint(bytes,offset).end;}else if(wire===2){const length=readVarint(bytes,offset);valueStart=length.end;offset=valueStart+Number(length.value);}else if(wire===1||wire===5){offset+=wire===1?8:4;}else throw new Error("Unsupported wire type");assert(number>0&&Number.isSafeInteger(offset)&&offset<=bytes.length,"Invalid field");result.push({number,wire,tag,body:bytes.slice(valueStart,offset),raw:bytes.slice(start,offset),start,valueStart});assert(result.length<100000,"Field limit");}return result;}

function only(collection,number){const matches=collection.filter(field=>field.number===number);assert(matches.length===1,"Ambiguous field");return matches[0];}

function integer(field){assert(field.wire===0,"Expected integer");const value=readVarint(field.body,0);assert(value.end===field.body.length&&value.value<=BigInt(Number.MAX_SAFE_INTEGER),"Unsafe integer");return Number(value.value);}

function replaceBody(field,body){if(equal(field.body,body))return field.raw;assert(field.wire===2,"Expected message");return join([field.tag,encodeVarint(body.length),body]);}

function replaceField(collection,field,replacement){return join(collection.map(candidate=>candidate===field?replacement:candidate.raw));}

function indexed(collection,key){const result=new Map();for(const field of collection){const identity=key(field);assert(!result.has(identity),"Duplicate identity");result.set(identity,field);}return result;}

function entityMap(roots){const collection=fields(only(roots,5).body);assert(collection.every(field=>field.number===1&&field.wire===2),"Unknown entity collection");return indexed(collection,field=>integer(only(fields(field.body),1)));}

function registryParts(roots){const root=only(roots,6);const tabs=fields(root.body);const placedTabs=tabs.filter(tab=>fields(tab.body).some(field=>field.number===1&&field.wire===0&&integer(field)===3));assert(placedTabs.length===1,"Unknown placed tab");const tab=placedTabs[0],tabFields=fields(tab.body),group=only(tabFields,3),groupFields=fields(group.body);assert(groupFields.length>=2&&groupFields[0].number===1&&groupFields[1].number===3,"Unknown group prefix");const members=indexed(groupFields.slice(2),field=>{const pair=fields(field.body);assert(field.number===5&&field.wire===2&&pair.length===2&&pair[0].number===1&&integer(pair[0])===200&&pair[1].number===2,"Unknown membership");return integer(pair[1]);});return {root,tabs,tab,tabFields,group,groupFields,members};}

function registryBytes(roots,members){const parts=registryParts(roots);const body=join([...parts.groupFields.slice(0,2).map(field=>field.raw),...members.values()]);const tab=replaceBody(parts.tab,replaceField(parts.tabFields,parts.group,replaceBody(parts.group,body)));return replaceBody(parts.root,replaceField(parts.tabs,parts.tab,tab));}

function transformParts(entity){const entityFields=fields(entity.body);const components=entityFields.filter(field=>field.number===6&&integer(only(fields(field.body),1))===1);assert(components.length===1,"Unknown transform");const component=components[0],componentFields=fields(component.body),transform=only(componentFields,11),vectors=fields(transform.body);assert(equal(vectors.map(field=>field.number),[1,2,3,501]),"Unknown vector layout");return {entityFields,component,componentFields,transform,vectors};}

function vectorBytes(entity,changes){if(!changes.size)return entity.raw;const parts=transformParts(entity);const transform=replaceBody(parts.transform,join(parts.vectors.map(field=>changes.get(field.number)??field.raw)));return replaceBody(entity,replaceField(parts.entityFields,parts.component,replaceBody(parts.component,replaceField(parts.componentFields,parts.transform,transform))));}

function vectorValues(vector){const axes=fields(vector.body),values=[0,0,0],seen=new Set();for(const axis of axes){assert(axis.number>=1&&axis.number<=3&&axis.wire===5&&!seen.has(axis.number),"Unknown axis");seen.add(axis.number);values[axis.number-1]=new DataView(axis.body.buffer,axis.body.byteOffset,4).getFloat32(0,true);}assert(values.every(Number.isFinite),"Nonfinite transform");return values;}

function vectorChanges(original,edited){const originals=transformParts(original).vectors,edits=transformParts(edited).vectors,changes=new Map();for(let index=0;index<3;index++){if(!equal(originals[index].raw,edits[index].raw)){assert(!equal(vectorValues(originals[index]),vectorValues(edits[index])),"Representation-only change");changes.set(originals[index].number,edits[index].raw);}}assert(equal(vectorBytes(original,changes),edited.raw),"Unaccounted record changes");return changes;}

function profile(entity,fingerprint){const records=fields(entity.body);const keys=records.map(field=>String(field.number)+([5,6].includes(field.number)?":"+integer(only(fields(field.body),1)):""));assert(equal(keys,"1 2 5:1 5:13 5:14 5:38 5:40 5:111 5:61 5:62 5:19 5:52 6:1 6:2 6:3 6:4 6:5 6:6 6:7 6:8 6:11 6:12 6:16 6:17 6:19 6:20 6:22 8".split(" ")),"Unobserved component layout");const model=integer(only(fields(only(records,2).body),1));assert(model>0&&model<0x40000000&&integer(only(records,8))===model,"Model mismatch");const prefix=Uint8Array.from([...String(model)].map(character=>character.charCodeAt(0)).concat(0));return fingerprint(join([prefix,...records.filter((field,index)=>!["1","2","5:1","6:1","8"].includes(keys[index])).map(field=>field.raw)]));}

function locations(bytes,pattern){const result=[];for(let offset=bytes.indexOf(pattern[0]);offset>=0;offset=bytes.indexOf(pattern[0],offset+1)){if(offset+pattern.length<=bytes.length&&pattern.every((value,index)=>bytes[offset+index]===value))result.push(offset);}return result;}

function screen(bytes,identity,present){assert(identity>=0x40400001&&identity<=0x407fffff,"Identity range");const canonical=encodeVarint(identity);const fixed=new Uint8Array(4);new DataView(fixed.buffer).setUint32(0,identity,true);const decimal=Uint8Array.from([...String(identity)].map(character=>character.charCodeAt(0)));const other=[fixed,fixed.slice().reverse(),decimal];for(let count=0;count<10-canonical.length;count++){other.push(join([canonical.slice(0,-1),Uint8Array.of(canonical.at(-1)|128),new Uint8Array(count).fill(128),Uint8Array.of(0)]));}assert(other.every(pattern=>locations(bytes,pattern).length===0),"Unapproved identity encoding");const hits=locations(bytes,canonical);if(!present){assert(!hits.length,"Unexpected absent identity");return;}const roots=fields(bytes.slice(20,-4)),entityRoot=only(roots,5),entity=entityMap(roots).get(identity),registry=registryParts(roots),member=registry.members.get(identity);assert(entity&&member,"Missing screened identity");const expected=[20+entityRoot.valueStart+entity.valueStart+only(fields(entity.body),1).valueStart,20+registry.root.valueStart+registry.tab.valueStart+registry.group.valueStart+member.valueStart+only(fields(member.body),2).valueStart].sort((first,second)=>first-second);assert(equal(hits,expected),"Unapproved identity location");}

function remap(record,original,replacement){const previous=encodeVarint(original),next=encodeVarint(replacement),hits=locations(record,previous);assert(previous.length===next.length&&hits.length===1,"Ambiguous identity remap");const output=record.slice();output.set(next,hits[0]);return output;}

function container(source,rootRecords){const payload=join(rootRecords),header=source.slice(0,20),view=new DataView(header.buffer);view.setUint32(0,payload.length+20,false);view.setUint32(16,payload.length,false);return join([header,payload,source.slice(-4)]);}

function runIndependentNativeTrial(sources,fingerprint,expectedInputs,expectedOutputs){
  const names=["base","control","local","incoming"],metadata=[1,2,40,46],choices=["base","local","incoming"];
  const roots={},entities={},members={};
  for(const name of names){
    const bytes=sources[name];assert(bytes instanceof Uint8Array&&fingerprint(bytes)===expectedInputs[name],"Unrecognized private regression input");
    const header=new DataView(bytes.buffer,bytes.byteOffset,20);assert(header.getUint32(0)===bytes.length-4&&header.getUint32(16)===bytes.length-24,"Invalid container length");assert(equal(bytes.slice(4,16),sources.base.slice(4,16))&&equal(bytes.slice(-4),sources.base.slice(-4)),"Container metadata mismatch");
    roots[name]=fields(bytes.slice(20,-4));entities[name]=entityMap(roots[name]);members[name]=registryParts(roots[name]).members;
    assert(equal(roots[name].map(field=>field.number),roots.base.map(field=>field.number)),"Root layout changed");
    for(const field of roots[name])if(!(name==="control"?[40]:[5,6,...metadata]).includes(field.number))assert(equal(field.raw,only(roots.base,field.number).raw),"Unexpected root change");
  }
  const baseEntities=entities.base,baseMembers=members.base;
  const operations={};
  for(const name of ["local","incoming"]){
    const removed=[...baseEntities.keys()].filter(identity=>!entities[name].has(identity));
    const added=[...entities[name].keys()].filter(identity=>!baseEntities.has(identity));
    const changes=new Map();
    for(const [identity,record] of entities[name])if(baseEntities.has(identity)&&!equal(baseEntities.get(identity).raw,record.raw))changes.set(identity,vectorChanges(baseEntities.get(identity),record));
    assert(equal([...entities[name].keys()],[...[...baseEntities.keys()].filter(identity=>!removed.includes(identity)),...added]),"Unexpected entity order");
    const profiles=new Set();for(const record of baseEntities.values()){try{profiles.add(profile(record,fingerprint));}catch{}}
    for(const identity of added)assert(profiles.has(profile(entities[name].get(identity),fingerprint))&&members[name].has(identity),"Missing template or membership");
    for(const identity of removed){assert(baseMembers.has(identity)&&!members[name].has(identity),"Invalid deletion");profile(baseEntities.get(identity),fingerprint);}
    const branchMembers=new Map([...baseMembers].filter(([identity])=>!removed.includes(identity)).map(([identity,field])=>[identity,field.raw]));
    for(const identity of added)branchMembers.set(identity,members[name].get(identity).raw);
    const branchEntities=[...[...baseEntities].filter(([identity])=>!removed.includes(identity)).map(([identity,field])=>vectorBytes(field,changes.get(identity)??new Map())),...added.map(identity=>entities[name].get(identity).raw)];
    const reconstructed=container(sources.base,roots.base.map(field=>field.number===5?replaceBody(field,join(branchEntities)):field.number===6?registryBytes(roots.base,branchMembers):metadata.includes(field.number)?only(roots[name],field.number).raw:field.raw));
    assert(equal(reconstructed,sources[name]),"Branch reconstruction failed");
    operations[name]={removed,added,changes};
  }
  const local=operations.local,incoming=operations.incoming;
  assert(local.removed.length===1&&!incoming.removed.length&&local.added.length===1&&incoming.added.length===1&&local.added[0]===incoming.added[0],"Unrecognized operation pattern");
  const conflict=local.removed[0],collision=local.added[0],replacement=collision+1;
  assert(incoming.changes.has(conflict),"Missing delete/modify conflict");
  for(const name of names)for(const identity of [conflict,collision,replacement])screen(sources[name],identity,entities[name].has(identity));
  assert(names.every(name=>!entities[name].has(replacement)),"Replacement already used");
  const remappedEntity=remap(entities.incoming.get(collision).raw,collision,replacement),remappedMember=remap(members.incoming.get(collision).raw,collision,replacement);
  assert(profile(fields(remappedEntity)[0],fingerprint)===profile(entities.incoming.get(collision),fingerprint),"Component changed during remap");
  const outputs=new Map(),report={};
  for(const envelope of choices)for(const resolution of choices){
    const combined=new Map();
    for(const [identity,record] of baseEntities){
      if(identity===conflict){if(resolution!=="local")combined.set(identity,resolution==="base"?record.raw:entities.incoming.get(identity).raw);continue;}
      const localChanges=local.changes.get(identity)??new Map(),incomingChanges=incoming.changes.get(identity)??new Map();
      assert([...localChanges.keys()].every(vector=>!incomingChanges.has(vector)),"Competing vector changes");
      combined.set(identity,vectorBytes(record,new Map([...localChanges,...incomingChanges])));
    }
    combined.set(collision,entities.local.get(collision).raw);combined.set(replacement,remappedEntity);
    const combinedMembers=new Map([...baseMembers].filter(([identity])=>combined.has(identity)).map(([identity,field])=>[identity,field.raw]));combinedMembers.set(collision,members.local.get(collision).raw);combinedMembers.set(replacement,remappedMember);
    const output=container(sources.base,roots.base.map(field=>field.number===5?replaceBody(field,join([...combined.values()])):field.number===6?registryBytes(roots.base,combinedMembers):metadata.includes(field.number)?only(roots[envelope],field.number).raw:field.raw));
    const outputRoots=fields(output.slice(20,-4)),outputEntities=entityMap(outputRoots),outputMembers=registryParts(outputRoots).members;
    assert(equal([...outputEntities.keys()],[...combined.keys()])&&[...outputEntities].every(([identity,record])=>equal(record.raw,combined.get(identity))),"Output entity verification failed");
    assert(equal([...outputMembers.keys()],[...combinedMembers.keys()])&&[...outputMembers].every(([identity,record])=>equal(record.raw,combinedMembers.get(identity))),"Output membership verification failed");
    for(const field of outputRoots)if(![5,6].includes(field.number))assert(equal(field.raw,only(roots[metadata.includes(field.number)?envelope:"base"],field.number).raw),"Output root mismatch");
    for(const identity of [conflict,collision,replacement])screen(output,identity,combined.has(identity));
    const key=envelope+"/"+resolution,digest=fingerprint(output);assert(digest===expectedOutputs[key],"Independent oracle mismatch");
    outputs.set(key,output);report[key]={bytes:output.length,entities:combined.size,memberships:combinedMembers.size,sha256:digest};
  }
  for(const name of names)assert(fingerprint(sources[name])===expectedInputs[name],"Input mutation");
  return {outputs,report};
}

const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');
const [directory, envelope, resolution, destination, ...extra] = process.argv.slice(2);
assert(directory && !extra.length, 'Usage: node scripts/independent-native-merge-trial.mjs <private archive directory> [<base|local|incoming> <base|local|incoming> <new destination.gil>]');
assert([envelope, resolution, destination].every(value => value === undefined) || [envelope, resolution, destination].every(Boolean), 'All three explicit export choices are required');
const sources = Object.fromEntries(Object.entries(sourceNames).map(([name, filename]) => [name, new Uint8Array(readFileSync(joinPath(directory, filename)))]));
const result = runIndependentNativeTrial(sources, fingerprint, inputHashes, outputHashes);
if (destination) {
  const output = result.outputs.get(envelope + '/' + resolution);
  assert(output, 'Unknown metadata or conflict choice');
  writeFileSync(destination, output, { flag: 'wx' });
}
console.log(JSON.stringify({ scope: 'exact private regression; native acceptance pending', metadata: 'complete roots 1, 2, 40, 46 selected from one source; alternative metadata is excluded from candidate', outputs: result.report }, null, 2));
