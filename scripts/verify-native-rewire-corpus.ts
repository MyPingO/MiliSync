import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectNativeDataRewire } from '../src/core/native-graph-rewires.ts';
import { applyControlledGraphEdits, stripControlledGraphEdits } from '../src/core/graph-structure-edits.ts';
import { applyGameplayValueEdits, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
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
interface ObservedInput { node: WireField; pin: WireField; owner: bigint; type: bigint; portOrdinal: number }
interface ObservedEdge extends ObservedInput { edge: WireField; target: bigint }
function observedEdges(graph: WireField): ObservedEdge[] {
  const fields = parts(graph), identity = parts(single(fields, 1));
  if (integer(identity[0]) !== 10000n || integer(identity[1]) !== 20000n || integer(identity[2]) !== 21001n) return [];
  const nodes = new Map(fields.filter(field => field.fieldNumber === 3).map(field => [integer(single(parts(field), 1)), field]));
  const result: ObservedEdge[] = [];
  for (const [owner, node] of nodes) for (const [portOrdinal, pin] of parts(node).filter(field => field.fieldNumber === 4).entries()) {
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
    if (output.length === 1) result.push({ node, pin, edge, owner, target, type, portOrdinal });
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

interface ConnectionChange { kind: 'addition' | 'removal'; source: ObservedInput; edge?: WireField }
function inputKey(source: Pick<ObservedInput, 'owner' | 'portOrdinal'>): string { return source.owner + ':' + source.portOrdinal; }
function observedUnconnectedInputs(graph: WireField): ObservedInput[] {
  const result: ObservedInput[] = [];
  for (const node of parts(graph).filter(field => field.fieldNumber === 3)) {
    const owner = integer(single(parts(node), 1));
    if (owner === undefined) continue;
    for (const [portOrdinal, pin] of parts(node).filter(field => field.fieldNumber === 4).entries()) {
      const pinParts = parts(pin), type = integer(single(pinParts, 4));
      if (type !== undefined && [3n, 4n, 5n].includes(type) && integer(parts(single(pinParts, 1))[0]) === 3n
        && ['1:2,2:2,4:0', '1:2,2:2,3:2,4:0'].includes(shape(pinParts))) result.push({ node, pin, owner, type, portOrdinal });
    }
  }
  return result;
}
function indexedPins(graph: WireField): Map<string, WireField> {
  const pins = new Map<string, WireField>();
  for (const node of parts(graph).filter(field => field.fieldNumber === 3)) {
    const owner = integer(single(parts(node), 1));
    if (owner === undefined) continue;
    for (const [portOrdinal, pin] of parts(node).filter(field => field.fieldNumber === 4).entries()) pins.set(inputKey({ owner, portOrdinal }), pin);
  }
  return pins;
}
function rewriteConnectionChanges(graph: WireField, changes: readonly ConnectionChange[]): Uint8Array {
  const replacements = new Map(changes.map(change => [inputKey(change.source), change]));
  assert.equal(replacements.size, changes.length);
  let applied = 0;
  const graphFields = parts(graph).map(node => {
    if (node.fieldNumber !== 3) return node.encoded;
    const nodeFields = parts(node), owner = integer(single(nodeFields, 1));
    let portOrdinal = -1;
    const revised = nodeFields.map(pin => {
      if (pin.fieldNumber !== 4) return pin.encoded;
      portOrdinal += 1;
      const change = owner === undefined ? undefined : replacements.get(inputKey({ owner, portOrdinal }));
      if (!change) return pin.encoded;
      applied += 1;
      return replaceLengthDelimitedPayload(pin, concatenateBytes([
        ...parts(pin).filter(field => field.fieldNumber !== 5).map(field => field.encoded), ...(change.edge ? [change.edge.encoded] : []),
      ]));
    });
    return replaceLengthDelimitedPayload(node, concatenateBytes(revised));
  });
  assert.equal(applied, changes.length);
  return replaceLengthDelimitedPayload(graph, concatenateBytes(graphFields));
}
const baseline = graphRecords(load('Conquest_Baseline.gil'));
const localControl = graphRecords(load('Control_A.gil')), incomingControl = graphRecords(load('Control_B.gil'));
const priorBytes = load('Conquest_Gameplay_Scalar_Corrected.gil'), prior = graphRecords(priorBytes);
const selected = new Map<number, Uint8Array>();
const alternatives = new Map<number, Uint8Array>();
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
    if (choices.length > 1) alternatives.set(ordinal, rewriteGraph(graph, choices.slice(0, -1)));
  }
}
assert.equal(acceptedRewires, 92);
assert.equal(eligibleGraphs, 17);
function replaceSelectedGraphs(bytes: Uint8Array, replacements: ReadonlyMap<number, Uint8Array>): Uint8Array {
  const records = graphRecords(bytes);
  return writeContainer(records.container, concatenateBytes(records.roots.map(root => root === records.root
  ? replaceLengthDelimitedPayload(root, concatenateBytes(records.wrappers.map((wrapper, ordinal) => {
    const replacement = replacements.get(ordinal);
    return replacement ? replaceLengthDelimitedPayload(wrapper, concatenateBytes(parts(wrapper).map(field => field.fieldNumber === 1 ? replacement : field.encoded))) : wrapper.encoded;
  }))) : root.encoded)));
}
const combined = replaceSelectedGraphs(priorBytes, selected);
assert.equal(combined.length, 21_833_454);
assert.equal(fingerprint(combined), '067e2c94326928246f998a45f288df8190c15096c7ec25b2492f9b244bdddf3e');
const actual = graphRecords(combined);
assert.equal(actual.wrappers.length, prior.wrappers.length);
for (const [ordinal, field] of prior.roots.entries()) if (field !== prior.root) assert.ok(bytesEqual(field.encoded, actual.roots[ordinal]!.encoded));
for (const [ordinal, wrapper] of actual.wrappers.entries()) {
  const expected = selected.get(ordinal);
  assert.ok(expected ? bytesEqual(graphOf(wrapper)!.encoded, expected) : bytesEqual(wrapper.encoded, prior.wrappers[ordinal]!.encoded));
}
function exact(actualBytes: Uint8Array, expectedBytes: Uint8Array, label: string): void {
  assert.equal(fingerprint(actualBytes), fingerprint(expectedBytes), label + ': fingerprint differs');
  assert.ok(bytesEqual(actualBytes, expectedBytes), label + ': bytes differ');
}
const baselineBytes = load('Conquest_Baseline.gil');
const localControlBytes = load('Control_A.gil'), incomingControlBytes = load('Control_B.gil');
const selectedEntries = [...selected.entries()];
const localRewires = new Map(selectedEntries.filter((_, ordinal) => ordinal % 2 === 0));
const incomingRewires = new Map(selectedEntries.filter((_, ordinal) => ordinal % 2 === 1));
const priorGameplay = stripGameplayValueEdits(baselineBytes, baselineBytes, priorBytes);
assert.equal(priorGameplay.edits.length, 3);
exact(priorGameplay.stripped, load('Conquest_Control_Assisted_Merged.gil'), 'Accepted gameplay reversal');
const localOrdinary = applyGameplayValueEdits(load('Edited_A.gil'), priorGameplay.edits.filter(edit => edit.original.kind === 'node-input'));
const incomingOrdinary = applyGameplayValueEdits(load('Edited_B.gil'), priorGameplay.edits.filter(edit => edit.original.kind !== 'node-input'));
const localEdited = replaceSelectedGraphs(localOrdinary, localRewires);
const incomingEdited = replaceSelectedGraphs(incomingOrdinary, incomingRewires);
for (const [control, ordinary, edited, selectedGraphs] of [
  [localControlBytes, localOrdinary, localEdited, localRewires],
  [incomingControlBytes, incomingOrdinary, incomingEdited, incomingRewires],
] as const) {
  const stripped = stripControlledGraphEdits(baselineBytes, control, replaceSelectedGraphs(control, selectedGraphs));
  assert.equal(stripped.edits.length, selectedGraphs.size);
  exact(stripped.stripped, control, 'Native graph adapter reversal');
  exact(applyControlledGraphEdits(ordinary, stripped.edits), edited, 'Native graph adapter reconstruction');
}
const inputs = { baseline: baselineBytes, localControl: localControlBytes, incomingControl: incomingControlBytes,
  localEdited, incomingEdited, confirmedUntouchedControls: true };
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.graphStructureEdits?.length, eligibleGraphs);
assert.equal(plan.graphStructureEdits.reduce((total, review) => total + review.localChanges.changedConnections + review.incomingChanges.changedConnections, 0), acceptedRewires);
assert.equal(plan.gameplayValueEdits?.length, 3);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
exact(resolveControlledProjectMerge(plan, {}), combined, 'Full controlled planner');
const reversed = planControlledProjectMerge({ ...inputs, localControl: incomingControlBytes, incomingControl: localControlBytes,
  localEdited: incomingEdited, incomingEdited: localEdited });
assert.equal(reversed.status, 'ready', JSON.stringify(reversed.blockers));
exact(resolveControlledProjectMerge(reversed, {}), combined, 'Reversed contributors');

const conflictOrdinal = [...localRewires.keys()].find(ordinal => alternatives.has(ordinal));
assert.notEqual(conflictOrdinal, undefined);
const alternative = alternatives.get(conflictOrdinal!)!;
const conflictIncoming = new Map(incomingRewires);
conflictIncoming.set(conflictOrdinal!, alternative);
const conflictPlan = planControlledProjectMerge({ ...inputs, incomingEdited: replaceSelectedGraphs(incomingOrdinary, conflictIncoming) });
assert.equal(conflictPlan.status, 'conflicts');
const conflicts = conflictPlan.graphStructureEdits!.filter(review => review.source === 'conflict');
assert.equal(conflicts.length, 1);
assert.throws(() => resolveControlledProjectMerge(conflictPlan, {}), /Resolve every graph conflict/);
for (const source of ['base', 'local', 'incoming'] as const) {
  const expectedGraphs = new Map(selected);
  if (source === 'base') expectedGraphs.delete(conflictOrdinal!);
  if (source === 'incoming') expectedGraphs.set(conflictOrdinal!, alternative);
  exact(resolveControlledProjectMerge(conflictPlan, { [conflicts[0]!.id]: source }), replaceSelectedGraphs(priorBytes, expectedGraphs), 'Native graph source choice ' + source);
}

const expandedConnections = new Map(selected);
const expandedAlternatives = new Map<number, Uint8Array>();
let additionAttempts = 0, removalAttempts = 0, acceptedAdditions = 0, acceptedRemovals = 0;
let graphsWithAdditions = 0, graphsWithRemovals = 0;
for (const [ordinal, wrapper] of baseline.wrappers.entries()) {
  const graph = graphOf(wrapper);
  if (!graph) continue;
  const edges = observedEdges(graph);
  if (!edges.length) continue;
  const matching = [localControl, incomingControl, prior].map(source => graphOf(source.wrappers[ordinal]!));
  if (!matching.every(record => record && bytesEqual(record.encoded, graph.encoded))) continue;
  const previousBytes = selected.get(ordinal);
  const startingGraph = previousBytes ? parseWireMessage(previousBytes)[0]! : graph;
  const previousCount = previousBytes ? inspectNativeDataRewire(graph, startingGraph, budget())!.changedConnections : 0;
  const startingPins = indexedPins(startingGraph);
  const changes: ConnectionChange[] = [];
  let added = 0, removed = 0, graphAdditionAttempts = 0;
  const admitted = (change: ConnectionChange): boolean => {
    const trial = [...changes, change];
    const edited = parseWireMessage(rewriteConnectionChanges(startingGraph, trial))[0]!;
    const summary = inspectNativeDataRewire(graph, edited, budget());
    if (!summary) return false;
    assert.equal(summary.changedConnections, previousCount + trial.length);
    const countChange = trial.reduce((total, item) => total + (item.kind === 'addition' ? 1 : -1), 0);
    assert.equal(summary.nextConnections ?? summary.connections, summary.connections + countChange);
    changes.push(change);
    return true;
  };
  for (const source of observedUnconnectedInputs(graph)) {
    if (added >= 8 || graphAdditionAttempts >= 128 || additionAttempts >= 2048) break;
    const destinations = new Set<string>();
    for (const destination of edges) {
      if (graphAdditionAttempts >= 128 || additionAttempts >= 2048) break;
      if (destination.owner === source.owner || destination.type !== source.type || destination.target === source.owner) continue;
      const encoded = destination.edge.encoded.join(',');
      if (destinations.has(encoded)) continue;
      destinations.add(encoded);
      graphAdditionAttempts += 1;
      additionAttempts += 1;
      if (admitted({ kind: 'addition', source, edge: destination.edge })) { added += 1; break; }
    }
  }
  for (const source of edges) {
    if (removed >= 8 || removalAttempts >= 2048) break;
    const retained = startingPins.get(inputKey(source));
    if (!single(parts(source.pin), 3) || !retained || !bytesEqual(source.pin.encoded, retained.encoded)) continue;
    removalAttempts += 1;
    if (admitted({ kind: 'removal', source })) removed += 1;
  }
  if (!changes.length) continue;
  acceptedAdditions += added;
  acceptedRemovals += removed;
  graphsWithAdditions += added > 0 ? 1 : 0;
  graphsWithRemovals += removed > 0 ? 1 : 0;
  expandedConnections.set(ordinal, rewriteConnectionChanges(startingGraph, changes));
  if (previousCount + changes.length > 1) expandedAlternatives.set(ordinal, rewriteConnectionChanges(startingGraph, changes.slice(0, -1)));
}
assert.equal(acceptedAdditions, 129);
assert.equal(acceptedRemovals, 38);
assert.equal(graphsWithAdditions, 25);
assert.equal(graphsWithRemovals, 15);
assert.equal(expandedConnections.size, 29);
const expandedOutput = replaceSelectedGraphs(priorBytes, expandedConnections);
assert.equal(expandedOutput.length, 21_834_524);
assert.equal(fingerprint(expandedOutput), '09bdf77920de08091e0ec2ef200afaf34a4092c6b8f9e7ec8044283af3f75e9d');
const expandedRecords = graphRecords(expandedOutput);
for (const [ordinal, root] of prior.roots.entries()) if (root !== prior.root) assert.ok(bytesEqual(root.encoded, expandedRecords.roots[ordinal]!.encoded));
for (const [ordinal, wrapper] of expandedRecords.wrappers.entries()) {
  const expected = expandedConnections.get(ordinal);
  assert.ok(expected ? bytesEqual(graphOf(wrapper)!.encoded, expected) : bytesEqual(wrapper.encoded, prior.wrappers[ordinal]!.encoded));
}
const expandedEntries = [...expandedConnections.entries()];
const localConnections = new Map(expandedEntries.filter((_, ordinal) => ordinal % 2 === 0));
const incomingConnections = new Map(expandedEntries.filter((_, ordinal) => ordinal % 2 === 1));
const expandedLocal = replaceSelectedGraphs(localOrdinary, localConnections);
const expandedIncoming = replaceSelectedGraphs(incomingOrdinary, incomingConnections);
for (const [control, ordinary, edited, selectedGraphs] of [
  [localControlBytes, localOrdinary, expandedLocal, localConnections],
  [incomingControlBytes, incomingOrdinary, expandedIncoming, incomingConnections],
] as const) {
  const extracted = stripControlledGraphEdits(baselineBytes, control, replaceSelectedGraphs(control, selectedGraphs));
  assert.equal(extracted.edits.length, selectedGraphs.size);
  exact(extracted.stripped, control, 'Expanded native graph reversal');
  exact(applyControlledGraphEdits(ordinary, extracted.edits), edited, 'Expanded native graph reconstruction');
}
const expandedInputs = { ...inputs, localEdited: expandedLocal, incomingEdited: expandedIncoming };
const expandedPlan = planControlledProjectMerge(expandedInputs);
assert.equal(expandedPlan.status, 'ready', JSON.stringify(expandedPlan.blockers));
assert.equal(expandedPlan.graphStructureEdits!.length, expandedConnections.size);
assert.equal(expandedPlan.graphStructureEdits!.reduce((total, review) => total + review.localChanges.changedConnections + review.incomingChanges.changedConnections, 0),
  acceptedRewires + acceptedAdditions + acceptedRemovals);
assert.equal(expandedPlan.gameplayValueEdits!.length, 3);
assert.equal(expandedPlan.changes.length, 1);
assert.equal(expandedPlan.luaSourceEdits!.length, 1);
exact(resolveControlledProjectMerge(expandedPlan, {}), expandedOutput, 'Expanded complete controlled planner');
const expandedReversed = planControlledProjectMerge({ ...expandedInputs, localControl: incomingControlBytes, incomingControl: localControlBytes,
  localEdited: expandedIncoming, incomingEdited: expandedLocal });
assert.equal(expandedReversed.status, 'ready', JSON.stringify(expandedReversed.blockers));
exact(resolveControlledProjectMerge(expandedReversed, {}), expandedOutput, 'Expanded reversed contributors');
const expandedConflictOrdinal = [...localConnections.keys()].find(ordinal => expandedAlternatives.has(ordinal));
assert.notEqual(expandedConflictOrdinal, undefined);
const expandedAlternative = expandedAlternatives.get(expandedConflictOrdinal!)!;
const expandedConflictingIncoming = new Map(incomingConnections);
expandedConflictingIncoming.set(expandedConflictOrdinal!, expandedAlternative);
const expandedConflictPlan = planControlledProjectMerge({ ...expandedInputs,
  incomingEdited: replaceSelectedGraphs(incomingOrdinary, expandedConflictingIncoming) });
assert.equal(expandedConflictPlan.status, 'conflicts');
const expandedConflicts = expandedConflictPlan.graphStructureEdits!.filter(review => review.source === 'conflict');
assert.equal(expandedConflicts.length, 1);
assert.throws(() => resolveControlledProjectMerge(expandedConflictPlan, {}), /Resolve every graph conflict/);
for (const source of ['base', 'local', 'incoming'] as const) {
  const expectedGraphs = new Map(expandedConnections);
  if (source === 'base') expectedGraphs.delete(expandedConflictOrdinal!);
  if (source === 'incoming') expectedGraphs.set(expandedConflictOrdinal!, expandedAlternative);
  exact(resolveControlledProjectMerge(expandedConflictPlan, { [expandedConflicts[0]!.id]: source }), replaceSelectedGraphs(priorBytes, expectedGraphs),
    'Expanded native graph complete-source choice ' + source);
}
for (const name of names) load(name);
console.log(JSON.stringify({ status: 'passed', inputFingerprintsVerified: names.length, inputsUnchanged: true, inspectedGraphs: baseline.wrappers.filter(wrapper => wrapper.fieldNumber === 1).length,
  observedExplicitPrimitiveEdges: observedExplicitEdges, candidateAttempts: attempts, eligibleGraphs, acceptedRewires,
  priorAcceptedSceneLuaGameplayBytesPreservedOutsideSelectedGraphs: true, constructedOutputBytes: combined.length, constructedOutputSha256: fingerprint(combined),
  fullControlledPlannerExercised: true, graphAdapterReversalAndReconstructionExact: true, bothContributorOrdersExact: true,
  completeGraphConflictChoicesVerified: 3, retainedGameplayEdits: priorGameplay.edits.length, retainedSceneEdits: plan.changes.length,
  retainedLuaEdits: plan.luaSourceEdits.length,
  expandedNativeConnections: { additionAttempts, removalAttempts, acceptedAdditions, acceptedRemovals, graphsWithAdditions, graphsWithRemovals,
    totalModifiedGraphs: expandedConnections.size, retainedRetargets: acceptedRewires, totalConnectionChanges: acceptedRewires + acceptedAdditions + acceptedRemovals,
    constructedOutputBytes: expandedOutput.length, constructedOutputSha256: fingerprint(expandedOutput),
    onlyOriginalWitnessesAndUnconnectedInputsUsed: true, removalFallbacksPreservedExactly: true,
    fullControlledPlannerExercised: true, graphAdapterReversalAndReconstructionExact: true, bothContributorOrdersExact: true,
    completeGraphConflictChoicesVerified: 3, priorAcceptedSceneLuaGameplayBytesPreservedOutsideSelectedGraphs: true },
  nativeEditorAcceptance: false, generatedGilFilesWritten: 0 }, null, 2));
