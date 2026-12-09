import { controlledGraphChangeIdentities } from './graph-structure-edits.ts';
import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type GraphPresentationProperty = 'position' | 'annotation';
export interface GraphNodePosition { horizontal: number | null; vertical: number | null }
export interface GraphNodeAnnotation extends GraphNodePosition { text: string }
export type GraphPresentationValue = GraphNodePosition | GraphNodeAnnotation | null;
export interface GraphPresentationEdit {
  identity: string;
  graphIdentity: string;
  graphName: string;
  nodeIdentity: string;
  property: GraphPresentationProperty;
  graphDescriptor: Uint8Array;
  graphContextFingerprint: string;
  original: Uint8Array;
  edited: Uint8Array;
  base: GraphPresentationValue;
  next: GraphPresentationValue;
}
export const graphPresentationLimits = Object.freeze({ bytes: 64 * 1024 * 1024, graphs: 4_096,
  edits: 4_096, nodes: 40_000, fields: 1_000_000, textBytes: 16_384 });

interface InspectionBudget { fields: number; nodes: number }
interface GraphRecord {
  field: WireField;
  parts: readonly WireField[];
  identity: string;
  name: string;
  descriptor: Uint8Array;
  contextFingerprint: string;
  wrapper: WireField;
  wrapperParts: readonly WireField[];
  ordinal: number;
}
interface GraphInventory { roots: readonly WireField[]; root: WireField | undefined; rootParts: readonly WireField[]; graphs: Map<string, GraphRecord> }
interface NodeRecord { field: WireField; parts: readonly WireField[]; identity: string; ordinal: number }
interface NodeEditGroup { original: NodeRecord; graphIdentity: string; graphDescriptor: Uint8Array; graphContextFingerprint: string; edits: GraphPresentationEdit[] }
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function freshBudget(): InspectionBudget { return { fields: 0, nodes: 0 }; }
function parse(bytes: Uint8Array, budget: InspectionBudget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.fields += fields.length;
  requireCondition(budget.fields <= graphPresentationLimits.fields, 'Graph presentation field limit exceeded.');
  return fields;
}
function children(field: WireField, budget: InspectionBudget): readonly WireField[] {
  requireCondition(field.wireType === 2, 'Graph presentation requires a message field.');
  return parse(field.value, budget);
}
function single(fields: readonly WireField[], number: number, wireType?: number): WireField | undefined {
  const matching = fields.filter(field => field.fieldNumber === number);
  requireCondition(matching.length <= 1 && (!matching.length || wireType === undefined || matching[0]!.wireType === wireType),
    'Ambiguous or unsupported graph presentation field ' + number + '.');
  return matching[0];
}
function textValue(field: WireField | undefined): string {
  requireCondition(field?.wireType === 2 && field.value.length <= graphPresentationLimits.textBytes, 'Unsupported graph presentation text.');
  return textDecoder.decode(field.value);
}
function sameFields(first: readonly WireField[], second: readonly WireField[]): boolean {
  return first.length === second.length && first.every((field, ordinal) => bytesEqual(field.encoded, second[ordinal]!.encoded));
}
function descriptorIdentity(field: WireField, budget: InspectionBudget): string {
  const fields = children(field, budget), shape = fields.map(part => part.fieldNumber + ':' + part.wireType).join(',');
  requireCondition(shape === '1:0,2:0,3:0,5:0' || shape === '1:0,2:0,3:0,4:0,5:0', 'Unsupported graph presentation identity.');
  return fields.map(part => part.fieldNumber + ':' + readUnsignedValue(part)).join('/');
}
function graphDescriptor(fields: readonly WireField[], budget: InspectionBudget): { identity: string; name: string; encoded: Uint8Array } {
  const identity = single(fields, 1, 2), name = single(fields, 2, 2);
  requireCondition(identity && name, 'Graph presentation identity or name is missing.');
  return { identity: descriptorIdentity(identity, budget), name: textValue(name), encoded: concatenateBytes([identity.encoded, name.encoded]) };
}
function inventory(bytes: Uint8Array, budget: InspectionBudget): GraphInventory {
  requireCondition(bytes instanceof Uint8Array && bytes.length <= graphPresentationLimits.bytes, 'Graph presentation input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'Graph presentation merging requires a GIL.');
  const roots = parse(container.payload, budget), root = single(roots, 10, 2), rootParts = root ? children(root, budget) : [];
  const graphs = new Map<string, GraphRecord>();
  for (const [ordinal, wrapper] of rootParts.entries()) {
    if (wrapper.fieldNumber !== 1) continue;
    requireCondition(graphs.size < graphPresentationLimits.graphs, 'Graph presentation graph limit exceeded.');
    const wrapperParts = children(wrapper, budget), field = single(wrapperParts, 1, 2);
    requireCondition(field, 'Graph presentation wrapper is incomplete.');
    const parts = children(field, budget), descriptor = graphDescriptor(parts, budget);
    requireCondition(!graphs.has(descriptor.identity), 'Duplicate graph presentation identity.');
    graphs.set(descriptor.identity, { field, parts, identity: descriptor.identity, name: descriptor.name,
      descriptor: descriptor.encoded, contextFingerprint: sha256Fingerprint(concatenateBytes(parts.filter(part => part.fieldNumber !== 3).map(part => part.encoded))),
      wrapper, wrapperParts, ordinal });
  }
  return { roots, root, rootParts, graphs };
}
function readNode(field: WireField, ordinal: number, budget: InspectionBudget): NodeRecord {
  requireCondition(field.fieldNumber === 3 && field.wireType === 2, 'Invalid graph presentation node record.');
  budget.nodes += 1;
  requireCondition(budget.nodes <= graphPresentationLimits.nodes, 'Graph presentation node limit exceeded.');
  const parts = children(field, budget), identity = single(parts, 1, 0);
  requireCondition(identity && readUnsignedValue(identity) <= 2_147_483_647n, 'Unsupported graph presentation node identity.');
  return { field, parts, identity: String(readUnsignedValue(identity)), ordinal };
}
function readNodes(graph: GraphRecord, budget: InspectionBudget): Map<string, NodeRecord> {
  const nodes = new Map<string, NodeRecord>();
  for (const [ordinal, field] of graph.parts.entries()) {
    if (field.fieldNumber !== 3) continue;
    const node = readNode(field, ordinal, budget);
    requireCondition(!nodes.has(node.identity), 'Duplicate graph presentation node identity.');
    nodes.set(node.identity, node);
  }
  return nodes;
}
function orderedPresentation(node: NodeRecord): boolean {
  if (node.parts.some((field, ordinal) => ordinal > 0 && field.fieldNumber < node.parts[ordinal - 1]!.fieldNumber)) return false;
  const definitions = node.parts.filter(field => field.fieldNumber === 2), kernels = node.parts.filter(field => field.fieldNumber === 3);
  return definitions.length === 1 && definitions[0]!.wireType === 2 && kernels.length <= 1 && kernels.every(field => field.wireType === 2)
    && [5, 6, 7].every(number => node.parts.filter(field => field.fieldNumber === number).length <= 1);
}
function propertyFields(node: NodeRecord, property: GraphPresentationProperty): readonly WireField[] {
  return node.parts.filter(field => property === 'position' ? field.fieldNumber === 5 || field.fieldNumber === 6 : field.fieldNumber === 7);
}
function finiteCoordinate(field: WireField | undefined): number | null | undefined {
  if (!field) return null;
  if (field.wireType !== 5) return undefined;
  const value = readFloat32Value(field);
  return Number.isFinite(value) ? value : undefined;
}
function propertyValue(node: NodeRecord, property: GraphPresentationProperty, budget: InspectionBudget): GraphPresentationValue | undefined {
  if (!orderedPresentation(node)) return undefined;
  if (property === 'position') {
    const horizontal = finiteCoordinate(node.parts.find(field => field.fieldNumber === 5));
    const vertical = finiteCoordinate(node.parts.find(field => field.fieldNumber === 6));
    return horizontal === undefined || vertical === undefined ? undefined : { horizontal, vertical };
  }
  const annotation = node.parts.find(field => field.fieldNumber === 7);
  if (!annotation) return null;
  if (annotation.wireType !== 2) return undefined;
  const parts = children(annotation, budget);
  if (parts.some(field => ![1, 2, 3].includes(field.fieldNumber)) || new Set(parts.map(field => field.fieldNumber)).size !== parts.length) return undefined;
  const text = parts.find(field => field.fieldNumber === 1);
  if (text && (text.wireType !== 2 || text.value.length > graphPresentationLimits.textBytes)) return undefined;
  const horizontal = finiteCoordinate(parts.find(field => field.fieldNumber === 2));
  const vertical = finiteCoordinate(parts.find(field => field.fieldNumber === 3));
  if (horizontal === undefined || vertical === undefined) return undefined;
  return { text: text ? textValue(text) : '', horizontal, vertical };
}
function nodeContext(node: NodeRecord): readonly WireField[] { return node.parts.filter(field => ![5, 6, 7].includes(field.fieldNumber)); }
function replaceProperties(node: NodeRecord, replacements: ReadonlyMap<GraphPresentationProperty, readonly WireField[]>): Uint8Array {
  const replacementFields = [...replacements.values()].flat().sort((first, second) => first.fieldNumber - second.fieldNumber);
  const retained = node.parts.filter(field => !((replacements.has('position') && [5, 6].includes(field.fieldNumber))
    || (replacements.has('annotation') && field.fieldNumber === 7)));
  const output: Uint8Array[] = [];
  let replacementOrdinal = 0;
  for (const field of retained) {
    while (replacementOrdinal < replacementFields.length && replacementFields[replacementOrdinal]!.fieldNumber < field.fieldNumber) {
      output.push(replacementFields[replacementOrdinal++]!.encoded);
    }
    output.push(field.encoded);
  }
  while (replacementOrdinal < replacementFields.length) output.push(replacementFields[replacementOrdinal++]!.encoded);
  return replaceLengthDelimitedPayload(node.field, concatenateBytes(output));
}
function presentationIdentity(property: GraphPresentationProperty, graphIdentity: string, nodeIdentity: string): string {
  return JSON.stringify([property, graphIdentity, nodeIdentity]);
}
function captureEdit(graph: GraphRecord, original: NodeRecord, edited: NodeRecord, property: GraphPresentationProperty,
  budget: InspectionBudget): GraphPresentationEdit {
  const base = propertyValue(original, property, budget), next = propertyValue(edited, property, budget);
  requireCondition(base !== undefined && next !== undefined, 'Unsupported graph presentation property.');
  return { identity: presentationIdentity(property, graph.identity, original.identity), graphIdentity: graph.identity,
    graphName: graph.name, nodeIdentity: original.identity, property, graphDescriptor: graph.descriptor.slice(), graphContextFingerprint: graph.contextFingerprint,
    original: original.field.encoded.slice(), edited: replaceProperties(original, new Map([[property, propertyFields(edited, property)]])), base, next };
}
function validatedEdit(provided: GraphPresentationEdit, budget: InspectionBudget): GraphPresentationEdit {
  requireCondition(provided && provided.original instanceof Uint8Array && provided.edited instanceof Uint8Array
    && provided.graphDescriptor instanceof Uint8Array && provided.original.length <= graphPresentationLimits.bytes
    && provided.edited.length <= graphPresentationLimits.bytes && provided.graphDescriptor.length <= graphPresentationLimits.textBytes + 128,
  'Invalid graph presentation edit.');
  requireCondition(provided.property === 'position' || provided.property === 'annotation', 'Unknown graph presentation property.');
  requireCondition(/^[a-f0-9]{64}$/.test(provided.graphContextFingerprint), 'Invalid graph presentation context fingerprint.');
  const descriptorParts = parse(provided.graphDescriptor, budget);
  requireCondition(descriptorParts.length === 2 && descriptorParts[0]!.fieldNumber === 1 && descriptorParts[1]!.fieldNumber === 2,
    'Invalid graph presentation descriptor.');
  const descriptor = graphDescriptor(descriptorParts, budget);
  const previous = parse(provided.original, budget), current = parse(provided.edited, budget);
  requireCondition(previous.length === 1 && current.length === 1, 'Graph presentation edit must contain one node.');
  const original = readNode(previous[0]!, 0, budget), edited = readNode(current[0]!, 0, budget);
  requireCondition(orderedPresentation(original) && orderedPresentation(edited) && original.identity === edited.identity,
    'Graph presentation node identity or native field order changed.');
  const targetNumbers = provided.property === 'position' ? [5, 6] : [7];
  requireCondition(sameFields(original.parts.filter(field => !targetNumbers.includes(field.fieldNumber)),
    edited.parts.filter(field => !targetNumbers.includes(field.fieldNumber))), 'Graph presentation edit changed other node data.');
  requireCondition(!sameFields(propertyFields(original, provided.property), propertyFields(edited, provided.property)), 'Graph presentation edit has no property change.');
  requireCondition(bytesEqual(replaceProperties(original, new Map([[provided.property, propertyFields(edited, provided.property)]])), edited.field.encoded),
    'Graph presentation node framing changed.');
  const base = propertyValue(original, provided.property, budget), next = propertyValue(edited, provided.property, budget);
  requireCondition(base !== undefined && next !== undefined, 'Unsupported graph presentation value.');
  const identity = presentationIdentity(provided.property, descriptor.identity, original.identity);
  requireCondition(provided.identity === identity && provided.graphIdentity === descriptor.identity && provided.graphName === descriptor.name
    && provided.nodeIdentity === original.identity, 'Graph presentation edit identity is inconsistent.');
  return { identity, graphIdentity: descriptor.identity, graphName: descriptor.name, nodeIdentity: original.identity,
    property: provided.property, graphDescriptor: descriptor.encoded, graphContextFingerprint: provided.graphContextFingerprint,
    original: original.field.encoded.slice(), edited: edited.field.encoded.slice(), base, next };
}
export function validateGraphPresentationEdit(edit: GraphPresentationEdit): GraphPresentationEdit {
  return validatedEdit(edit, freshBudget());
}
function indexEdits(edits: readonly GraphPresentationEdit[], budget: InspectionBudget): Map<string, NodeEditGroup> {
  requireCondition(edits.length <= graphPresentationLimits.edits, 'Too many graph presentation edits.');
  const groups = new Map<string, NodeEditGroup>(), identities = new Set<string>();
  for (const provided of edits) {
    const edit = validatedEdit(provided, budget);
    requireCondition(!identities.has(edit.identity), 'Duplicate graph presentation edit.'); identities.add(edit.identity);
    const key = JSON.stringify([edit.graphIdentity, edit.nodeIdentity]), previous = groups.get(key);
    if (previous) {
      requireCondition(bytesEqual(previous.original.field.encoded, edit.original) && bytesEqual(previous.graphDescriptor, edit.graphDescriptor)
        && previous.graphContextFingerprint === edit.graphContextFingerprint, 'Graph presentation edits disagree about their original node or graph.');
      previous.edits.push(edit);
    } else groups.set(key, { original: readNode(parse(edit.original, budget)[0]!, 0, budget),
      graphIdentity: edit.graphIdentity, graphDescriptor: edit.graphDescriptor, graphContextFingerprint: edit.graphContextFingerprint, edits: [edit] });
  }
  return groups;
}
function writeNodes(bytes: Uint8Array, source: GraphInventory, replacements: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>, budget: InspectionBudget): Uint8Array {
  if (!replacements.size) return bytes;
  requireCondition(source.root, 'Selected graph presentation collection is missing.');
  const byOrdinal = new Map([...source.graphs.values()].map(graph => [graph.ordinal, graph]));
  const payload = concatenateBytes(source.rootParts.map((wrapper, ordinal) => {
    const graph = byOrdinal.get(ordinal), nodes = graph ? replacements.get(graph.identity) : undefined;
    if (!graph || !nodes) return wrapper.encoded;
    const fields = readNodes(graph, budget), byNodeOrdinal = new Map([...fields.values()].map(node => [node.ordinal, node]));
    requireCondition([...nodes.keys()].every(identity => fields.has(identity)), 'A selected graph presentation node is missing.');
    const graphBytes = replaceLengthDelimitedPayload(graph.field, concatenateBytes(graph.parts.map((field, fieldOrdinal) => {
      const node = byNodeOrdinal.get(fieldOrdinal);
      return node ? nodes.get(node.identity) ?? field.encoded : field.encoded;
    })));
    return replaceLengthDelimitedPayload(wrapper, concatenateBytes(graph.wrapperParts.map(field => field === graph.field ? graphBytes : field.encoded)));
  }));
  const output = writeContainer(readContainer(bytes), concatenateBytes(source.roots.map(field => field === source.root
    ? replaceLengthDelimitedPayload(field, payload) : field.encoded)));
  requireCondition(output.length <= graphPresentationLimits.bytes, 'Graph presentation output exceeds 64 MiB.');
  return output;
}
function rewriteEdits(bytes: Uint8Array, edits: readonly GraphPresentationEdit[], reverse: boolean, strictContext: boolean): Uint8Array {
  if (!edits.length) return bytes;
  const budget = freshBudget(), groups = indexEdits(edits, budget), source = inventory(bytes, budget);
  const nodesByGraph = new Map<string, Map<string, NodeRecord>>(), replacements = new Map<string, Map<string, Uint8Array>>();
  for (const group of groups.values()) {
    const graph = source.graphs.get(group.graphIdentity);
    requireCondition(graph && graph.wrapperParts.length === 1 && bytesEqual(graph.descriptor, group.graphDescriptor), 'Selected graph presentation context changed.');
    if (strictContext) requireCondition(graph.contextFingerprint === group.graphContextFingerprint, 'Selected graph presentation metadata changed.');
    let nodes = nodesByGraph.get(graph.identity);
    if (!nodes) { nodes = readNodes(graph, budget); nodesByGraph.set(graph.identity, nodes); }
    const actual = nodes.get(group.original.identity);
    requireCondition(actual && orderedPresentation(actual) && sameFields(nodeContext(actual), nodeContext(group.original)),
      'Selected graph presentation node data or field order changed.');
    const nextProperties = new Map<GraphPresentationProperty, readonly WireField[]>();
    const originalProperties = new Map<GraphPresentationProperty, readonly WireField[]>();
    for (const edit of group.edits) {
      const next = readNode(parse(edit.edited, budget)[0]!, 0, budget);
      nextProperties.set(edit.property, propertyFields(next, edit.property));
      originalProperties.set(edit.property, propertyFields(group.original, edit.property));
      requireCondition(sameFields(propertyFields(actual, edit.property), reverse ? propertyFields(next, edit.property) : propertyFields(group.original, edit.property)),
        'Selected graph presentation property no longer matches its reviewed source.');
    }
    if (strictContext) requireCondition(bytesEqual(actual.field.encoded, reverse ? replaceProperties(group.original, nextProperties) : group.original.field.encoded),
      'Selected graph presentation node includes an unreviewed change.');
    const rewritten = replaceProperties(actual, reverse ? originalProperties : nextProperties);
    const graphReplacements = replacements.get(graph.identity) ?? new Map<string, Uint8Array>();
    graphReplacements.set(actual.identity, rewritten); replacements.set(graph.identity, graphReplacements);
  }
  return writeNodes(bytes, source, replacements, budget);
}

/** Extract only existing-node presentation fields; every other graph change remains visible. */
export function stripGraphPresentationEdits(baseline: Uint8Array, control: Uint8Array, valueStrippedEdited: Uint8Array): {
  stripped: Uint8Array; edits: GraphPresentationEdit[];
} {
  const changedGraphs = controlledGraphChangeIdentities(control, valueStrippedEdited);
  if (!changedGraphs.length) return { stripped: valueStrippedEdited, edits: [] };
  const budget = freshBudget(), ancestor = inventory(baseline, budget), before = inventory(control, budget), after = inventory(valueStrippedEdited, budget);
  const edits: GraphPresentationEdit[] = [];
  for (const identity of changedGraphs) {
    const original = before.graphs.get(identity)!, edited = after.graphs.get(identity)!, shared = ancestor.graphs.get(identity);
    if (original.wrapperParts.length !== 1 || edited.wrapperParts.length !== 1) continue;
    const originalNodes = readNodes(original, budget), editedNodes = readNodes(edited, budget);
    const editedIdentities = [...editedNodes.keys()];
    if (originalNodes.size !== editedNodes.size || [...originalNodes.keys()].some((nodeIdentity, ordinal) => nodeIdentity !== editedIdentities[ordinal])) continue;
    for (const previous of originalNodes.values()) {
      const current = editedNodes.get(previous.identity)!;
      if (bytesEqual(previous.field.encoded, current.field.encoded) || !orderedPresentation(previous) || !orderedPresentation(current)
        || !sameFields(nodeContext(previous), nodeContext(current))) continue;
      for (const property of ['position', 'annotation'] as const) {
        if (sameFields(propertyFields(previous, property), propertyFields(current, property))) continue;
        if (propertyValue(previous, property, budget) === undefined || propertyValue(current, property, budget) === undefined) continue;
        requireCondition(shared && bytesEqual(shared.field.encoded, original.field.encoded),
          'An edited presentation graph differs from its shared ancestor in the untouched control.');
        requireCondition(edits.length < graphPresentationLimits.edits, 'Too many graph presentation edits.');
        edits.push(captureEdit(original, previous, current, property, budget));
      }
    }
  }
  if (!edits.length) return { stripped: valueStrippedEdited, edits: [] };
  const stripped = rewriteEdits(valueStrippedEdited, edits, true, false);
  requireCondition(bytesEqual(rewriteEdits(stripped, edits, false, false), valueStrippedEdited), 'Graph presentation extraction did not reconstruct its source exactly.');
  return { stripped, edits };
}

/** Apply selected independent presentation properties before applying gameplay values. */
export function applyGraphPresentationEdits(bytes: Uint8Array, edits: readonly GraphPresentationEdit[]): Uint8Array {
  const output = rewriteEdits(bytes, edits, false, true);
  requireCondition(bytesEqual(rewriteEdits(output, edits, true, true), bytes), 'Graph presentation output changed unrelated bytes.');
  return output;
}

/** Reverse one contributor's complete standalone presentation batch after reversing its gameplay values. */
export function reverseGraphPresentationEdits(bytes: Uint8Array, edits: readonly GraphPresentationEdit[]): Uint8Array {
  const output = rewriteEdits(bytes, edits, true, true);
  requireCondition(bytesEqual(rewriteEdits(output, edits, false, true), bytes), 'Graph presentation reversal changed unrelated bytes.');
  return output;
}

export function sameGraphPresentationValue(first: GraphPresentationValue, second: GraphPresentationValue): boolean {
  if (first === null || second === null) return first === second;
  return Object.is(first.horizontal, second.horizontal) && Object.is(first.vertical, second.vertical)
    && ('text' in first ? first.text : undefined) === ('text' in second ? second.text : undefined);
}
