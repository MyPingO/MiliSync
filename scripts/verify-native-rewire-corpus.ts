import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectNativeDataRewire } from '../src/core/native-graph-rewires.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && !extra.length, 'Usage: node scripts/verify-native-rewire-corpus.ts <existing-eight-file-corpus>');
const originals = {
  'Conquest_Baseline.gil': '045c286a73fa8fb2f117d901b6f941d6edafe398031fb14973d945356fd48b6c',
  'Control_A.gil': '8bf48f497d4a2575aad2854256105053edcf8bc76eff8883e4ded3476a466a73',
  'Control_B.gil': 'a75958911ee1f8e550f0dad2f15a744affcdf05451ee647264ee824eb5f9024d',
  'Edited_A.gil': '6ab90bc1b097727ffc21d3e9bafd584d1d2d39ce405f8377714b6c47725e370f',
  'Edited_B.gil': '675bb94e5522eafd873a02f18269e51416d1b2b07721ce5bb6314c1629f4f278',
  'Conquest_Control_Assisted_Merged.gil': '8ec2037810135edc64a509a839f889b92384489fe8bd542456953074dea20a7d',
  'Conquest_Gameplay_Scalar_Corrected.gil': '51a22032ef5a8a03e6f057caaab070aa98e71115defb6b54f2354cef58768bfe',
  'Conquest_Gameplay_Scalar_Corrected Re-Export.gil': '47ea9297434bcf25640bf345cd22e9830bd6f95d4dba8a86eb6327d091931536',
};
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof originals): Uint8Array {
  const bytes = new Uint8Array(readFileSync(join(directory!, name)));
  assert.equal(fingerprint(bytes), originals[name], 'Original fingerprint mismatch: ' + name);
  return bytes;
}
const names = Object.keys(originals) as (keyof typeof originals)[];
for (const name of names) load(name);
const single = (fields: readonly WireField[], number: number) => {
  const matches = fields.filter(field => field.fieldNumber === number);
  return matches.length === 1 ? matches[0] : undefined;
};
const parts = (field: WireField | undefined): readonly WireField[] => field?.wireType === 2 ? parseWireMessage(field.value) : [];
const integer = (field: WireField | undefined) => field?.wireType === 0 ? readUnsignedValue(field) : undefined;
const shape = (fields: readonly WireField[]) => fields.map(field => field.fieldNumber + ':' + field.wireType).join(',');
function graphRecords(bytes: Uint8Array) {
  const container = readContainer(bytes), roots = parseWireMessage(container.payload), root = single(roots, 10)!;
  return { container, roots, root, wrappers: parts(root) };
}
function graphOf(wrapper: WireField): WireField | undefined { return wrapper.fieldNumber === 1 ? single(parts(wrapper), 1) : undefined; }
interface ObservedEdge { node: WireField; pin: WireField; edge: WireField; owner: bigint; target: bigint; type: bigint }
function observedEdges(graph: WireField): ObservedEdge[] {
  const fields = parts(graph), identity = parts(single(fields, 1));
  if (integer(identity[0]) !== 10000n || integer(identity[1]) !== 20000n || integer(identity[2]) !== 21001n) return [];
  const nodes = new Map(fields.filter(field => field.fieldNumber === 3).map(field => [integer(single(parts(field), 1)), field]));
  const result: ObservedEdge[] = [];
  for (const [owner, node] of nodes) for (const pin of parts(node).filter(field => field.fieldNumber === 4)) {
    const pinParts = parts(pin), source = parts(single(pinParts, 1)), type = integer(single(pinParts, 4));
    if (owner === undefined || type === undefined || ![3n, 4n, 5n].includes(type) || integer(source[0]) !== 3n) continue;
    if (!['1:2,2:2,4:0,5:2', '1:2,2:2,3:2,4:0,5:2'].includes(shape(pinParts))) continue;
    const edge = single(pinParts, 5)!, targetParts = parts(edge), target = integer(targetParts[0]);
    if (target === undefined || shape(targetParts) !== '1:0,2:2,3:2' || !nodes.has(target)) continue;
    const output = parts(nodes.get(target)).filter(field => field.fieldNumber === 4).filter(field => {
      const outputParts = parts(field), shell = single(outputParts, 1), kernel = single(outputParts, 2);
      return shell && kernel && bytesEqual(shell.value, targetParts[1]!.value) && bytesEqual(kernel.value, targetParts[2]!.value)
        && integer(parts(shell)[0]) === 4n && integer(single(outputParts, 4)) === type;
    });
    if (output.length === 1) result.push({ node, pin, edge, owner, target, type });
  }
  return result;
}
function rewriteGraph(graph: WireField, choices: readonly { source: ObservedEdge; destination: ObservedEdge }[]): Uint8Array {
  const replacements = new Map(choices.map(choice => [choice.source.pin.start + ':' + choice.source.node.start, choice]));
  return replaceLengthDelimitedPayload(graph, concatenateBytes(parts(graph).map(node => {
    if (node.fieldNumber !== 3) return node.encoded;
    const newParts = parts(node).map(pin => {
      if (pin.fieldNumber !== 4) return pin.encoded;
      const choice = replacements.get(pin.start + ':' + node.start);
      if (!choice) return pin.encoded;
      return replaceLengthDelimitedPayload(pin, concatenateBytes(parts(pin).map(field => field.fieldNumber === 5 ? choice.destination.edge.encoded : field.encoded)));
    });
    return replaceLengthDelimitedPayload(node, concatenateBytes(newParts));
  })));
}
const baseline = graphRecords(load('Conquest_Baseline.gil'));
const localControl = graphRecords(load('Control_A.gil')), incomingControl = graphRecords(load('Control_B.gil'));
const priorBytes = load('Conquest_Gameplay_Scalar_Corrected.gil'), prior = graphRecords(priorBytes);
const selected = new Map<number, Uint8Array>();
let acceptedRewires = 0, eligibleGraphs = 0, observedExplicitEdges = 0, attempts = 0;
const budget = () => ({ fields: 0, nodes: 0, connections: 0 });
for (const [ordinal, wrapper] of baseline.wrappers.entries()) {
  const graph = graphOf(wrapper);
  if (!graph) continue;
  const edges = observedEdges(graph);
  observedExplicitEdges += edges.length;
  if (!edges.length) continue;
  const localGraph = graphOf(localControl.wrappers[ordinal]!), incomingGraph = graphOf(incomingControl.wrappers[ordinal]!), priorGraph = graphOf(prior.wrappers[ordinal]!);
  if (!localGraph || !incomingGraph || !priorGraph || ![localGraph, incomingGraph, priorGraph].every(record => bytesEqual(record.encoded, graph.encoded))) continue;
  const choices: { source: ObservedEdge; destination: ObservedEdge }[] = [];
  let graphAttempts = 0;
  for (const source of edges) {
    if (choices.length >= 8 || graphAttempts >= 512) break;
    for (const destination of edges) {
      if (graphAttempts >= 512) break;
      if (destination.owner === source.owner || destination.type !== source.type || destination.target === source.owner || bytesEqual(destination.edge.encoded, source.edge.encoded)) continue;
      graphAttempts += 1; attempts += 1;
      const trial = [...choices, { source, destination }];
      const edited = parseWireMessage(rewriteGraph(graph, trial))[0]!;
      const summary = inspectNativeDataRewire(graph, edited, budget());
      if (!summary) continue;
      assert.equal(summary.changedConnections, trial.length);
      choices.push({ source, destination });
      break;
    }
  }
  if (choices.length) {
    eligibleGraphs += 1;
    acceptedRewires += choices.length;
    const expected = rewriteGraph(graph, choices);
    assert.equal(inspectNativeDataRewire(graph, parseWireMessage(expected)[0]!, budget())?.changedConnections, choices.length);
    selected.set(ordinal, expected);
  }
}
assert.ok(acceptedRewires > 0 && eligibleGraphs > 0);
const combined = writeContainer(prior.container, concatenateBytes(prior.roots.map(root => root === prior.root
  ? replaceLengthDelimitedPayload(root, concatenateBytes(prior.wrappers.map((wrapper, ordinal) => {
    const replacement = selected.get(ordinal);
    return replacement ? replaceLengthDelimitedPayload(wrapper, concatenateBytes(parts(wrapper).map(field => field.fieldNumber === 1 ? replacement : field.encoded))) : wrapper.encoded;
  }))) : root.encoded)));
const actual = graphRecords(combined);
assert.equal(actual.wrappers.length, prior.wrappers.length);
for (const [ordinal, field] of prior.roots.entries()) if (field !== prior.root) assert.ok(bytesEqual(field.encoded, actual.roots[ordinal]!.encoded));
for (const [ordinal, wrapper] of actual.wrappers.entries()) {
  const expected = selected.get(ordinal);
  assert.ok(expected ? bytesEqual(graphOf(wrapper)!.encoded, expected) : bytesEqual(wrapper.encoded, prior.wrappers[ordinal]!.encoded));
}
for (const name of names) load(name);
console.log(JSON.stringify({ status: 'passed', inputFingerprintsVerified: names.length, inputsUnchanged: true, inspectedGraphs: baseline.wrappers.filter(wrapper => wrapper.fieldNumber === 1).length,
  observedExplicitPrimitiveEdges: observedExplicitEdges, candidateAttempts: attempts, eligibleGraphs, acceptedRewires,
  priorAcceptedSceneLuaGameplayBytesPreservedOutsideSelectedGraphs: true, constructedOutputBytes: combined.length, constructedOutputSha256: fingerprint(combined),
  fullControlledPlannerExercised: false, nativeEditorAcceptance: false, generatedGilFilesWritten: 0 }, null, 2));
