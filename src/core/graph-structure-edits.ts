import { inspectNativeDataRewire } from './native-graph-rewires.ts';
import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export interface GraphVersionSummary { nodes: number; connections: number }
export interface GraphChangeSummary {
  addedNodes: number;
  removedNodes: number;
  changedNodes: number;
  changedConnections: number;
  changedVariables: number;
  changedAnnotations: number;
}
export interface ControlledGraphEdit {
  identity: string;
  name: string;
  original: Uint8Array;
  edited: Uint8Array;
  base: GraphVersionSummary;
  next: GraphVersionSummary;
  changes: GraphChangeSummary;
}
interface InspectionBudget { fields: number; nodes: number; connections: number }
interface GraphRecord { field: WireField; parts: readonly WireField[]; identity: string; name: string }
interface GraphLocation { graph: GraphRecord; wrapper: WireField; wrapperParts: readonly WireField[]; ordinal: number }
interface GraphInventory { root: WireField | undefined; rootFields: readonly WireField[]; records: GraphLocation[] }
interface NodeRecord { field: WireField; parts: readonly WireField[]; identity: bigint; pins: readonly WireField[] }
interface PinRecord { field: WireField; parts: readonly WireField[]; key: string; kind: bigint; type: bigint | undefined }
const maximumBytes = 64 * 1024 * 1024;
const maximumGraphs = 4096;
const maximumEdits = 256;
const maximumNodes = 20_000;
const maximumConnections = 100_000;
const maximumFields = 1_000_000;
const maximumTextBytes = 16_384;
const maximumInteger = 2_147_483_647n;
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function freshBudget(): InspectionBudget { return { fields: 0, nodes: 0, connections: 0 }; }
function parse(bytes: Uint8Array, budget: InspectionBudget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.fields += fields.length;
  requireCondition(budget.fields <= maximumFields, 'Graph inspection field budget exceeded.');
  return fields;
}
function children(field: WireField, budget: InspectionBudget): readonly WireField[] {
  requireCondition(field.wireType === 2, 'Expected a length-delimited graph record.');
  return parse(field.value, budget);
}
function single(fields: readonly WireField[], number: number): WireField | undefined {
  const matches = fields.filter(field => field.fieldNumber === number);
  requireCondition(matches.length <= 1, 'Duplicate graph field ' + number + '.');
  return matches[0];
}
function integer(field: WireField | undefined): bigint | undefined {
  return field?.wireType === 0 ? readUnsignedValue(field) : undefined;
}
function requiredInteger(field: WireField | undefined, label: string): bigint {
  const value = integer(field);
  requireCondition(value !== undefined && value <= maximumInteger, 'Unsupported ' + label + '.');
  return value;
}
function stringValue(field: WireField | undefined): string {
  requireCondition(field?.wireType === 2 && field.value.length <= maximumTextBytes, 'Unsupported graph text.');
  return textDecoder.decode(field.value);
}
function sameFields(first: readonly WireField[], second: readonly WireField[]): boolean {
  return first.length === second.length && first.every((field, ordinal) => bytesEqual(field.encoded, second[ordinal]!.encoded));
}
function without(fields: readonly WireField[], excluded: readonly number[]): readonly WireField[] {
  return fields.filter(field => !excluded.includes(field.fieldNumber));
}
function fieldShape(fields: readonly WireField[]): string {
  return fields.map(field => field.fieldNumber + ':' + field.wireType).join(',');
}
function allowedFields(fields: readonly WireField[], types: ReadonlyMap<number, number>, repeated: readonly number[] = []): void {
  const seen = new Set<number>();
  for (const field of fields) {
    requireCondition(types.get(field.fieldNumber) === field.wireType, 'Unsupported graph metadata or record shape.');
    requireCondition(repeated.includes(field.fieldNumber) || !seen.has(field.fieldNumber), 'Duplicate graph metadata field.');
    seen.add(field.fieldNumber);
  }
}
function identityKey(field: WireField, budget: InspectionBudget): string {
  const fields = children(field, budget);
  requireCondition(['1:0,2:0,3:0,5:0', '1:0,2:0,3:0,4:0,5:0'].includes(fieldShape(fields)), 'Unsupported graph identity.');
  return fields.map(part => part.fieldNumber + ':' + readUnsignedValue(part)).join('/');
}
function readGraph(field: WireField, budget: InspectionBudget): GraphRecord {
  requireCondition(field.fieldNumber === 1 && field.wireType === 2, 'Unsupported graph wrapper.');
  const parts = children(field, budget);
  const identity = single(parts, 1);
  requireCondition(identity, 'Graph identity is missing.');
  return { field, parts, identity: identityKey(identity, budget), name: stringValue(single(parts, 2)) };
}
function inspectRoots(bytes: Uint8Array, budget: InspectionBudget): readonly WireField[] {
  requireCondition(bytes instanceof Uint8Array && bytes.length <= maximumBytes, 'Graph input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'Graph merging requires a GIL.');
  return parse(container.payload, budget);
}
function graphRoot(rootFields: readonly WireField[]): WireField | undefined {
  const root = single(rootFields, 10);
  requireCondition(!root || root.wireType === 2, 'Unsupported graph collection.');
  return root;
}
function inventory(rootFields: readonly WireField[], budget: InspectionBudget): GraphInventory {
  const root = graphRoot(rootFields);
  const records: GraphLocation[] = [];
  const identities = new Set<string>();
  for (const [ordinal, wrapper] of (root ? children(root, budget) : []).entries()) {
    if (wrapper.fieldNumber !== 1) continue;
    requireCondition(records.length < maximumGraphs, 'Too many graph records.');
    const wrapperParts = children(wrapper, budget);
    const field = single(wrapperParts, 1);
    requireCondition(field, 'Graph wrapper is missing its graph.');
    const graph = readGraph(field, budget);
    requireCondition(!identities.has(graph.identity), 'Duplicate graph identity.');
    identities.add(graph.identity);
    records.push({ graph, wrapper, wrapperParts, ordinal });
  }
  return { root, rootFields, records };
}
function changedGraphPairs(control: Uint8Array, edited: Uint8Array, budget: InspectionBudget): { first: GraphInventory; second: GraphInventory; changed: [GraphLocation, GraphLocation][] } | undefined {
  const firstRoots = inspectRoots(control, budget), secondRoots = inspectRoots(edited, budget);
  const firstRoot = graphRoot(firstRoots), secondRoot = graphRoot(secondRoots);
  if ((!firstRoot && !secondRoot) || (firstRoot && secondRoot && bytesEqual(firstRoot.encoded, secondRoot.encoded))) return undefined;
  const firstWrappers = firstRoot ? children(firstRoot, budget).filter(field => field.fieldNumber === 1) : [];
  const secondWrappers = secondRoot ? children(secondRoot, budget).filter(field => field.fieldNumber === 1) : [];
  if (sameFields(firstWrappers, secondWrappers)) return undefined;
  const first = inventory(firstRoots, budget), second = inventory(secondRoots, budget);
  requireCondition(first.records.length === second.records.length, 'Creating or deleting whole graphs is unsupported.');
  const changed: [GraphLocation, GraphLocation][] = [];
  for (const [ordinal, previous] of first.records.entries()) {
    const next = second.records[ordinal]!;
    requireCondition(previous.graph.identity === next.graph.identity && previous.graph.name === next.graph.name
      && bytesEqual(single(previous.graph.parts, 1)!.encoded, single(next.graph.parts, 1)!.encoded)
      && bytesEqual(single(previous.graph.parts, 2)!.encoded, single(next.graph.parts, 2)!.encoded), 'Graph identity, name or collection order changed.');
    requireCondition(sameFields(without(previous.wrapperParts, [1]), without(next.wrapperParts, [1])), 'Unsupported graph wrapper metadata change.');
    if (!bytesEqual(previous.graph.field.encoded, next.graph.field.encoded)) {
      requireCondition(previous.wrapperParts.length === 1 && next.wrapperParts.length === 1, 'Unsupported graph wrapper metadata.');
      changed.push([previous, next]);
    } else requireCondition(bytesEqual(previous.wrapper.encoded, next.wrapper.encoded), 'Graph wrapper framing changed.');
  }
  requireCondition(changed.length <= maximumEdits, 'Too many changed graphs.');
  return { first, second, changed };
}

function validateAnnotation(field: WireField, budget: InspectionBudget): void {
  const parts = children(field, budget);
  allowedFields(parts, new Map([[1, 2], [2, 5], [3, 5]]));
  const text = single(parts, 1);
  if (text) stringValue(text);
  for (const number of [2, 3]) {
    const coordinate = single(parts, number);
    if (coordinate) requireCondition(Number.isFinite(readFloat32Value(coordinate)), 'Nonfinite annotation coordinate.');
  }
}
function primitiveType(field: WireField, budget: InspectionBudget): bigint | undefined {
  if (field.wireType !== 2) return undefined;
  const parts = children(field, budget);
  const descriptor = parts.find(part => part.fieldNumber === 4);
  if (!descriptor || descriptor.wireType !== 2) return undefined;
  const descriptorParts = children(descriptor, budget);
  if (fieldShape(descriptorParts) !== '1:0,100:2' || integer(descriptorParts[0]) !== 1n) return undefined;
  const typeParts = children(descriptorParts[1]!, budget);
  if (fieldShape(typeParts) !== '1:0') return undefined;
  const type = integer(typeParts[0]);
  if (type === undefined || ![3n, 4n, 5n, 6n].includes(type)) return undefined;
  const widget = type === 3n ? 2n : type === 4n ? 6n : type === 5n ? 4n : 5n;
  const payloadNumber = type === 3n ? 102 : type === 4n ? 106 : type === 5n ? 104 : 105;
  if (!['1:0,4:2,' + payloadNumber + ':2', '1:0,2:0,4:2,' + payloadNumber + ':2'].includes(fieldShape(parts))
    || integer(parts[0]) !== widget || (parts.length === 4 && integer(parts[1]) !== 1n)) return undefined;
  const storage = parts[parts.length - 1]!;
  const leaves = children(storage, budget);
  if (leaves.length > 1) return undefined;
  let canonicalLeaf: Uint8Array = new Uint8Array();
  if (leaves.length) {
    const leaf = leaves[0]!;
    if (leaf.fieldNumber !== 1) return undefined;
    if (type === 3n) {
      const value = integer(leaf);
      if (value === undefined || BigInt.asUintN(64, BigInt.asIntN(32, value)) !== value) return undefined;
      canonicalLeaf = encodeUnsignedField(1, value);
    } else if (type === 4n) {
      const value = integer(leaf);
      if (value === undefined || value > 1n) return undefined;
      canonicalLeaf = encodeUnsignedField(1, value);
    } else if (type === 5n) {
      if (leaf.wireType !== 5 || !Number.isFinite(readFloat32Value(leaf))) return undefined;
      canonicalLeaf = encodeFloat32Field(1, readFloat32Value(leaf));
    } else {
      if (leaf.wireType !== 2 || leaf.value.length > maximumTextBytes) return undefined;
      stringValue(leaf);
      canonicalLeaf = encodeBytesField(1, leaf.value);
    }
  }
  const canonical = encodeBytesField(field.fieldNumber, concatenateBytes([
    encodeUnsignedField(1, widget), ...(parts.length === 4 ? [encodeUnsignedField(2, 1n)] : []),
    encodeBytesField(4, concatenateBytes([encodeUnsignedField(1, 1n), encodeBytesField(100, encodeUnsignedField(1, type))])),
    encodeBytesField(payloadNumber, canonicalLeaf),
  ]));
  return bytesEqual(canonical, field.encoded) ? type : undefined;
}
function signature(field: WireField | undefined, budget: InspectionBudget): { key: string; kind: bigint } {
  requireCondition(field, 'Graph port signature is missing.');
  const parts = children(field, budget);
  requireCondition(['1:0', '1:0,2:0'].includes(fieldShape(parts)), 'Unsupported dynamic or reference-bearing graph port.');
  const kind = requiredInteger(parts[0], 'graph port kind');
  const index = parts.length === 2 ? requiredInteger(parts[1], 'graph port index') : 0n;
  requireCondition([1n, 2n, 3n, 4n].includes(kind), 'Unsupported graph port kind.');
  return { kind, key: kind + ':' + index };
}
function readPin(field: WireField, budget: InspectionBudget, retainPersistentIdentity = false): PinRecord {
  const parts = children(field, budget);
  allowedFields(parts, new Map([[1, 2], [2, 2], [3, 2], [4, 0], [5, 2], ...(retainPersistentIdentity ? [[7, 0] as [number, number]] : [])]), [5]);
  const persistentIdentity = single(parts, 7);
  if (persistentIdentity) requiredInteger(persistentIdentity, 'persistent graph port identity');
  const shell = signature(single(parts, 1), budget), kernel = signature(single(parts, 2), budget);
  requireCondition(shell.kind === kernel.kind, 'Graph port directions disagree.');
  const type = integer(single(parts, 4));
  const value = single(parts, 3);
  if (shell.kind === 1n || shell.kind === 2n) requireCondition(type === undefined && !value, 'Flow ports cannot carry values.');
  else {
    requireCondition(type !== undefined && [3n, 4n, 5n].includes(type), 'Unsupported graph port value type.');
    requireCondition(!value || primitiveType(value, budget) === type, 'Unsupported graph port value.');
  }
  return { field, parts, key: shell.key + '/' + kernel.key, kind: shell.kind, type };
}
function readNodes(graph: GraphRecord, budget: InspectionBudget): Map<bigint, NodeRecord> {
  const result = new Map<bigint, NodeRecord>();
  for (const field of graph.parts.filter(part => part.fieldNumber === 3)) {
    budget.nodes += 1;
    requireCondition(budget.nodes <= maximumNodes, 'Graph node inspection limit exceeded.');
    const parts = children(field, budget);
    allowedFields(parts, new Map([[1, 0], [2, 2], [3, 2], [4, 2], [5, 5], [6, 5], [7, 2], [8, 2], [9, 0]]), [4]);
    const identity = requiredInteger(single(parts, 1), 'graph node identity');
    requireCondition(!result.has(identity), 'Duplicate graph node identity.');
    requireCondition(single(parts, 2), 'Graph node definition is missing.');
    for (const number of [5, 6]) {
      const coordinate = single(parts, number);
      if (coordinate) requireCondition(Number.isFinite(readFloat32Value(coordinate)), 'Nonfinite graph node coordinate.');
    }
    const pins = parts.filter(part => part.fieldNumber === 4);
    for (const pin of pins) {
      const connections = children(pin, budget).filter(part => part.fieldNumber === 5);
      budget.connections += connections.length;
      requireCondition(budget.connections <= maximumConnections, 'Graph connection inspection limit exceeded.');
    }
    result.set(identity, { field, parts, identity, pins });
  }
  return result;
}
function builtinDefinition(field: WireField | undefined, budget: InspectionBudget): boolean {
  if (!field || field.wireType !== 2) return false;
  const fields = children(field, budget);
  return fieldShape(fields) === '1:0,2:0,3:0,5:0' && integer(fields[0]) === 10001n && integer(fields[1]) === 20000n
    && integer(fields[2]) === 22000n && integer(fields[3]) !== undefined && integer(fields[3])! > 0n;
}
function variableRecords(graph: GraphRecord, budget: InspectionBudget): { field: WireField; parts: readonly WireField[]; name: string }[] {
  const names = new Set<string>();
  return graph.parts.filter(field => field.fieldNumber === 6).map(field => {
    const parts = children(field, budget), name = stringValue(single(parts, 2));
    requireCondition(name && !names.has(name), 'Duplicate or missing graph variable name.');
    names.add(name);
    return { field, parts, name };
  });
}
function strictVariable(parts: readonly WireField[], budget: InspectionBudget): void {
  allowedFields(parts, new Map([[2, 2], [3, 0], [4, 2], [5, 0], [7, 0], [8, 0]]));
  const value = single(parts, 4), type = integer(single(parts, 3));
  requireCondition(value && type !== undefined && primitiveType(value, budget) === type, 'Unsupported graph variable default.');
  const visibility = integer(single(parts, 5));
  requireCondition(visibility === undefined || visibility <= 1n, 'Unsupported graph variable visibility.');
}
function nodeTemplate(node: NodeRecord, budget: InspectionBudget): { fingerprint: string; pins: Map<string, PinRecord> } {
  allowedFields(node.parts, new Map([[1, 0], [2, 2], [3, 2], [4, 2], [5, 5], [6, 5], [7, 2]]), [4]);
  requireCondition(builtinDefinition(single(node.parts, 2), budget) && builtinDefinition(single(node.parts, 3), budget), 'Node structural changes require existing basic server templates.');
  const pins = new Map<string, PinRecord>();
  const encodedPins = node.pins.map(field => {
    const pin = readPin(field, budget);
    requireCondition(!pins.has(pin.key), 'Duplicate graph port identity.');
    pins.set(pin.key, pin);
    const parts = pin.parts.map(part => part.fieldNumber === 3 ? encodeBytesField(3, new Uint8Array()) : part.encoded);
    return encodeBytesField(field.fieldNumber, concatenateBytes(parts.filter((_, ordinal) => pin.parts[ordinal]!.fieldNumber !== 5)));
  });
  const annotation = single(node.parts, 7);
  if (annotation) validateAnnotation(annotation, budget);
  return { fingerprint: sha256Fingerprint(concatenateBytes([
    single(node.parts, 2)!.encoded, single(node.parts, 3)!.encoded, ...encodedPins,
  ])), pins };
}
function validateConnectionProfile(graph: GraphRecord, nodes: Map<bigint, NodeRecord>, budget: InspectionBudget): Map<bigint, { fingerprint: string; pins: Map<string, PinRecord> }> {
  const identity = children(single(graph.parts, 1)!, budget);
  requireCondition(integer(identity[0]) === 10000n && integer(identity[1]) === 20000n && integer(identity[2]) === 21001n,
    'Structural node and connection changes require an ordinary server graph.');
  allowedFields(graph.parts, new Map([[1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [6, 2]]), [3, 4, 5, 6]);
  for (const variable of variableRecords(graph, budget)) strictVariable(variable.parts, budget);
  for (const annotation of graph.parts.filter(field => field.fieldNumber === 5)) validateAnnotation(annotation, budget);
  const templates = new Map([...nodes].map(([identity, node]) => [identity, nodeTemplate(node, budget)]));
  for (const [identity, template] of templates) for (const pin of template.pins.values()) {
    const targets = new Set<string>();
    for (const connection of pin.parts.filter(field => field.fieldNumber === 5)) {
      const parts = children(connection, budget);
      requireCondition(fieldShape(parts) === '1:0,2:2,3:2', 'Unsupported graph connection metadata.');
      const targetIdentity = requiredInteger(parts[0], 'connection target');
      const target = templates.get(targetIdentity);
      requireCondition(target, 'A graph connection has a missing target node.');
      const shell = signature(parts[1], budget), kernel = signature(parts[2], budget);
      const key = shell.key + '/' + kernel.key;
      const targetPin = target.pins.get(key);
      requireCondition(targetPin, 'A graph connection targets an unobserved port.');
      requireCondition((pin.kind === 2n && targetPin.kind === 1n) || (pin.kind === 3n && targetPin.kind === 4n), 'Unsupported graph connection direction.');
      requireCondition(pin.type === targetPin.type, 'Graph connection value types disagree.');
      const edge = targetIdentity + '/' + key;
      requireCondition(!targets.has(edge), 'Duplicate graph connection.');
      targets.add(edge);
    }
    requireCondition(pin.kind !== 3n || targets.size <= 1, 'An input value port has multiple sources.');
    requireCondition(nodes.has(identity), 'Graph node identity is missing.');
  }
  for (const mapping of graph.parts.filter(field => field.fieldNumber === 4)) {
    const parts = children(mapping, budget);
    requireCondition(fieldShape(parts) === '1:2,2:0,3:2,4:2', 'Unsupported graph interface mapping.');
    const target = templates.get(requiredInteger(parts[1], 'interface mapping target'));
    requireCondition(target, 'An interface mapping has a missing target node.');
    const external = signature(parts[0], budget), shell = signature(parts[2], budget), kernel = signature(parts[3], budget);
    requireCondition(target.pins.has(shell.key + '/' + kernel.key) && external.kind === shell.kind && shell.kind === kernel.kind, 'An interface mapping targets an unsupported port.');
  }
  return templates;
}
function connectionCount(nodes: Map<bigint, NodeRecord>, budget: InspectionBudget): number {
  let count = 0;
  for (const node of nodes.values()) for (const pin of node.pins) count += children(pin, budget).filter(field => field.fieldNumber === 5).length;
  return count;
}
function changedFieldCount(first: readonly WireField[], second: readonly WireField[]): number {
  return Array.from({ length: Math.max(first.length, second.length) }, (_, ordinal) =>
    first[ordinal] && second[ordinal] && bytesEqual(first[ordinal]!.encoded, second[ordinal]!.encoded) ? 0 : 1).reduce((sum: number, count) => sum + count, 0);
}
function compareGraphs(original: GraphRecord, edited: GraphRecord, budget: InspectionBudget): ControlledGraphEdit {
  requireCondition(original.identity === edited.identity && original.name === edited.name, 'Graph identity or name changed.');
  requireCondition(!bytesEqual(original.field.encoded, edited.field.encoded), 'Graph edit does not change a graph.');
  requireCondition(sameFields(without(original.parts, [3, 5, 6]), without(edited.parts, [3, 5, 6])), 'Unsupported graph metadata or interface change.');
  const nativeRewire = inspectNativeDataRewire(original.field, edited.field, budget);
  if (nativeRewire) {
    const summary = { nodes: nativeRewire.nodes, connections: nativeRewire.connections };
    return {
      identity: original.identity, name: original.name, original: Uint8Array.from(original.field.encoded), edited: Uint8Array.from(edited.field.encoded),
      base: { ...summary }, next: { ...summary, connections: nativeRewire.nextConnections ?? nativeRewire.connections },
      changes: { addedNodes: 0, removedNodes: 0, changedNodes: nativeRewire.changedNodes, changedConnections: nativeRewire.changedConnections,
        changedVariables: 0, changedAnnotations: 0 },
    };
  }
  const previousNodes = readNodes(original, budget), nextNodes = readNodes(edited, budget);
  const retainedBefore = [...previousNodes.keys()].filter(identity => nextNodes.has(identity));
  const retainedAfter = [...nextNodes.keys()].filter(identity => previousNodes.has(identity));
  requireCondition(retainedBefore.join(',') === retainedAfter.join(','), 'Existing graph node order changed.');
  const changes: GraphChangeSummary = { addedNodes: 0, removedNodes: 0, changedNodes: 0, changedConnections: 0, changedVariables: 0, changedAnnotations: 0 };
  for (const [identity, previous] of previousNodes) {
    const next = nextNodes.get(identity);
    if (!next) { changes.removedNodes += 1; continue; }
    if (bytesEqual(previous.field.encoded, next.field.encoded)) continue;
    changes.changedNodes += 1;
    requireCondition(sameFields(without(previous.parts, [4, 5, 6, 7]), without(next.parts, [4, 5, 6, 7])), 'Unsupported node definition or dependency change.');
    requireCondition(previous.pins.length === next.pins.length, 'Changing graph port declarations is unsupported.');
    for (const [ordinal, previousPin] of previous.pins.entries()) {
      const nextPin = next.pins[ordinal]!;
      if (bytesEqual(previousPin.encoded, nextPin.encoded)) continue;
      const previousParts = children(previousPin, budget), nextParts = children(nextPin, budget);
      requireCondition(sameFields(without(previousParts, [3, 5]), without(nextParts, [3, 5])), 'Graph port declarations or dynamic bindings changed.');
      const previousValue = single(previousParts, 3), nextValue = single(nextParts, 3);
      if ((!previousValue) !== (!nextValue) || (previousValue && nextValue && !bytesEqual(previousValue.encoded, nextValue.encoded))) {
        const previousPinRecord = readPin(previousPin, budget, true), nextPinRecord = readPin(nextPin, budget, true);
        requireCondition(previousValue && nextValue && previousPinRecord.kind === 3n && nextPinRecord.kind === 3n
          && primitiveType(previousValue, budget) === previousPinRecord.type && primitiveType(nextValue, budget) === previousPinRecord.type,
        'Unsupported graph input value change.');
      }
      changes.changedConnections += changedFieldCount(previousParts.filter(field => field.fieldNumber === 5), nextParts.filter(field => field.fieldNumber === 5));
    }
    const previousComment = single(previous.parts, 7), nextComment = single(next.parts, 7);
    if (previousComment) validateAnnotation(previousComment, budget);
    if (nextComment) validateAnnotation(nextComment, budget);
    if ((!previousComment) !== (!nextComment) || (previousComment && nextComment && !bytesEqual(previousComment.encoded, nextComment.encoded))) changes.changedAnnotations += 1;
  }
  for (const identity of nextNodes.keys()) if (!previousNodes.has(identity)) changes.addedNodes += 1;
  const previousVariables = variableRecords(original, budget), nextVariables = variableRecords(edited, budget);
  requireCondition(previousVariables.length === nextVariables.length, 'Creating or deleting graph variables is unsupported.');
  for (const [ordinal, previous] of previousVariables.entries()) {
    const next = nextVariables[ordinal]!;
    requireCondition(previous.name === next.name && sameFields(without(previous.parts, [4]), without(next.parts, [4])), 'Graph variable declarations changed.');
    if (bytesEqual(previous.field.encoded, next.field.encoded)) continue;
    strictVariable(previous.parts, budget);
    strictVariable(next.parts, budget);
    changes.changedVariables += 1;
  }
  const previousComments = original.parts.filter(field => field.fieldNumber === 5), nextComments = edited.parts.filter(field => field.fieldNumber === 5);
  if (!sameFields(previousComments, nextComments)) {
    for (const comment of [...previousComments, ...nextComments]) validateAnnotation(comment, budget);
    changes.changedAnnotations += changedFieldCount(previousComments, nextComments);
  }
  if (changes.addedNodes || changes.removedNodes || changes.changedConnections) {
    const previousTemplates = validateConnectionProfile(original, previousNodes, budget);
    const nextTemplates = validateConnectionProfile(edited, nextNodes, budget);
    const knownTemplates = new Set([...previousTemplates.values()].map(template => template.fingerprint));
    for (const [identity, template] of nextTemplates) if (!previousNodes.has(identity)) requireCondition(knownTemplates.has(template.fingerprint), 'Added graph nodes must match an existing template in the same graph.');
    changes.changedConnections += [...previousNodes].filter(([identity]) => !nextNodes.has(identity)).reduce((total, [, node]) =>
      total + connectionCount(new Map([[node.identity, node]]), budget), 0);
    changes.changedConnections += [...nextNodes].filter(([identity]) => !previousNodes.has(identity)).reduce((total, [, node]) =>
      total + connectionCount(new Map([[node.identity, node]]), budget), 0);
  }
  return { identity: original.identity, name: original.name, original: original.field.encoded.slice(), edited: edited.field.encoded.slice(),
    base: { nodes: previousNodes.size, connections: connectionCount(previousNodes, budget) },
    next: { nodes: nextNodes.size, connections: connectionCount(nextNodes, budget) }, changes };
}

function replaceGraphs(bytes: Uint8Array, replacements: ReadonlyMap<string, Uint8Array>): Uint8Array {
  if (!replacements.size) return bytes;
  const budget = freshBudget(), rootFields = inspectRoots(bytes, budget), locations = inventory(rootFields, budget);
  const byOrdinal = new Map(locations.records.filter(location => replacements.has(location.graph.identity)).map(location => [location.ordinal, location]));
  requireCondition(byOrdinal.size === replacements.size && locations.root, 'A selected graph is missing from the resolved merge.');
  const rootParts = children(locations.root, budget);
  const rootPayload = concatenateBytes(rootParts.map((wrapper, ordinal) => {
    const location = byOrdinal.get(ordinal);
    if (!location) return wrapper.encoded;
    return replaceLengthDelimitedPayload(wrapper, concatenateBytes(location.wrapperParts.map(part => part.fieldNumber === 1 ? replacements.get(location.graph.identity)! : part.encoded)));
  }));
  return writeContainer(readContainer(bytes), concatenateBytes(rootFields.map(field => field === locations.root ? replaceLengthDelimitedPayload(field, rootPayload) : field.encoded)));
}

/** Identify affected graph identities without interpreting unchanged node payloads. */
export function controlledGraphChangeIdentities(control: Uint8Array, edited: Uint8Array): string[] {
  const difference = changedGraphPairs(control, edited, freshBudget());
  return difference?.changed.map(([previous]) => previous.graph.identity) ?? [];
}
export function hasControlledGraphChanges(control: Uint8Array, edited: Uint8Array): boolean {
  return controlledGraphChangeIdentities(control, edited).length > 0;
}
/** Restore each edited graph to its untouched control and establish exact reconstruction. */
export function stripControlledGraphEdits(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array): { stripped: Uint8Array; edits: ControlledGraphEdit[] } {
  const budget = freshBudget(), difference = changedGraphPairs(control, edited, budget);
  if (!difference || !difference.changed.length) return { stripped: edited, edits: [] };
  const ancestors = new Map(inventory(inspectRoots(baseline, budget), budget).records.map(location => [location.graph.identity, location.graph]));
  const edits = difference.changed.map(([previous, next]) => {
    const ancestor = ancestors.get(previous.graph.identity);
    requireCondition(ancestor && bytesEqual(ancestor.field.encoded, previous.graph.field.encoded), 'An edited graph differs from its shared ancestor in the untouched control.');
    return compareGraphs(ancestor, next.graph, budget);
  });
  const stripped = replaceGraphs(edited, new Map(edits.map(edit => [edit.identity, edit.original])));
  requireCondition(bytesEqual(replaceGraphs(stripped, new Map(edits.map(edit => [edit.identity, edit.edited]))), edited), 'Graph field framing did not reconstruct exactly.');
  return { stripped, edits };
}
/** Re-derive metadata before accepting caller-supplied graph edits into private plan state. */
export function validateControlledGraphEdit(edit: ControlledGraphEdit): ControlledGraphEdit {
  requireCondition(edit && edit.original instanceof Uint8Array && edit.edited instanceof Uint8Array
    && edit.original.length <= maximumBytes && edit.edited.length <= maximumBytes, 'Invalid graph edit.');
  const budget = freshBudget(), previous = parse(edit.original, budget), next = parse(edit.edited, budget);
  requireCondition(previous.length === 1 && next.length === 1, 'Invalid graph edit record.');
  const result = compareGraphs(readGraph(previous[0]!, budget), readGraph(next[0]!, budget), budget);
  requireCondition(result.identity === edit.identity, 'Graph edit identity is inconsistent.');
  return result;
}
/** Copy complete selected graphs and reverse the result to prove unrelated bytes remain exact. */
export function applyControlledGraphEdits(bytes: Uint8Array, edits: readonly ControlledGraphEdit[]): Uint8Array {
  if (!edits.length) return bytes;
  requireCondition(edits.length <= maximumEdits, 'Too many combined graph edits.');
  const validated = edits.map(validateControlledGraphEdit), identities = new Set(validated.map(edit => edit.identity));
  requireCondition(identities.size === validated.length, 'Duplicate selected graph edit.');
  const budget = freshBudget(), before = inventory(inspectRoots(bytes, budget), budget);
  const originals = new Map(before.records.map(location => [location.graph.identity, location.graph.field.encoded]));
  for (const edit of validated) requireCondition(originals.has(edit.identity) && bytesEqual(originals.get(edit.identity)!, edit.original), 'The resolved merge changed a selected graph context.');
  const output = replaceGraphs(bytes, new Map(validated.map(edit => [edit.identity, edit.edited])));
  const actual = stripControlledGraphEdits(bytes, bytes, output);
  requireCondition(actual.edits.length === validated.length && bytesEqual(actual.stripped, bytes), 'Graph output changed unrelated data.');
  for (const edit of actual.edits) requireCondition(validated.some(expected => expected.identity === edit.identity && bytesEqual(expected.edited, edit.edited)), 'Graph output failed exact verification.');
  return output;
}
