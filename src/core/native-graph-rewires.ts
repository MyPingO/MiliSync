import { createGameplayValueReadBudget, decodeGameplayGraphValue } from './gameplay-value-data.ts';
import type { GameplayValueReadBudget } from './gameplay-value-data.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export interface NativeRewireBudget { fields: number; nodes: number; connections: number; rewireWork?: number }
export interface NativeRewireSummary { nodes: number; connections: number; nextConnections?: number; changedNodes: number; changedConnections: number }
interface Signature { kind: bigint; index: bigint; bytes: Uint8Array }
interface Port { field: WireField; parts: readonly WireField[]; shell?: Signature; kernel?: Signature; edges: Edge[] }
interface Edge { field: WireField; target: bigint; shell: Signature; kernel: Signature }
interface Node {
  identity: bigint; basic: boolean; ports: Port[];
  shellPorts: Map<string, Port[]>; kernelCounts: Map<string, number>;
  unreadableShell: boolean; missingKernelKinds: Set<bigint>;
}
interface Inventory { nodes: Map<bigint, Node>; adjacency: Map<bigint, Set<bigint>>; connections: number }
interface InputConnection { edge: Edge; type: bigint }
interface InputPortProfile { edge?: Edge; type: bigint; hasLiteral: boolean }
interface Replacement { node: bigint; portOrdinal: number; original: WireField; edited: WireField }
const maximumInteger = 2_147_483_647n;
const primitiveTypes = new Set([3n, 4n, 5n]);
class UnsupportedRewire extends Error {}
function requireProfile(condition: unknown): asserts condition {
  if (!condition) throw new UnsupportedRewire('Outside the native data-rewire profile.');
}
function parse(field: WireField, budget: NativeRewireBudget): readonly WireField[] {
  requireProfile(field.wireType === 2);
  const fields = parseWireMessage(field.value);
  budget.fields += fields.length;
  if (budget.fields > 1_000_000) throw new Error('Graph inspection field budget exceeded.');
  return fields;
}
function unique(fields: readonly WireField[], number: number): WireField | undefined {
  const matches = fields.filter(field => field.fieldNumber === number);
  requireProfile(matches.length <= 1);
  return matches[0];
}
function integer(field: WireField | undefined): bigint | undefined {
  if (field?.wireType !== 0) return undefined;
  const value = readUnsignedValue(field);
  return value <= maximumInteger && bytesEqual(field.encoded, encodeUnsignedField(field.fieldNumber, value)) ? value : undefined;
}
function shape(fields: readonly WireField[]): string {
  return fields.map(field => field.fieldNumber + ':' + field.wireType).join(',');
}
function descriptor(field: WireField | undefined, budget: NativeRewireBudget, graph: boolean): boolean {
  if (field?.wireType !== 2) return false;
  const parts = parse(field, budget);
  return shape(parts) === '1:0,2:0,3:0,5:0' && integer(parts[0]) === (graph ? 10000n : 10001n)
    && integer(parts[1]) === 20000n && integer(parts[2]) === (graph ? 21001n : 22000n)
    && integer(parts[3]) !== undefined && integer(parts[3])! > 0n;
}
function signature(field: WireField | undefined, budget: NativeRewireBudget): Signature | undefined {
  if (field?.wireType !== 2) return undefined;
  const parts = parse(field, budget);
  if (!['1:0', '1:0,2:0'].includes(shape(parts))) return undefined;
  const kind = integer(parts[0]), index = parts.length === 2 ? integer(parts[1]) : 0n;
  if (kind === undefined || index === undefined) return undefined;
  return { kind, index, bytes: field.value };
}
function signatureKey(signature: Signature): string { return signature.kind + ':' + signature.index; }
function sameSignature(first: Signature | undefined, second: Signature | undefined): boolean {
  return Boolean(first && second && first.kind === second.kind && first.index === second.index);
}
function readEdge(field: WireField, budget: NativeRewireBudget): Edge {
  const parts = parse(field, budget);
  requireProfile(shape(parts) === '1:0,2:2,3:2');
  const target = integer(parts[0]), shell = signature(parts[1], budget), kernel = signature(parts[2], budget);
  requireProfile(target !== undefined && shell && kernel);
  budget.connections += 1;
  if (budget.connections > 100_000) throw new Error('Graph connection inspection limit exceeded.');
  return { field, target, shell, kernel };
}
function basicNode(parts: readonly WireField[], budget: NativeRewireBudget): boolean {
  const metadata = parts.filter(field => field.fieldNumber !== 4);
  if (!['1:0,2:2,3:2', '1:0,2:2,3:2,5:5', '1:0,2:2,3:2,6:5',
    '1:0,2:2,3:2,5:5,6:5', '1:0,2:2,3:2,5:5,6:5,7:2'].includes(shape(metadata))) return false;
  return descriptor(unique(parts, 2), budget, false) && descriptor(unique(parts, 3), budget, false);
}
function inventory(parts: readonly WireField[], budget: NativeRewireBudget): Inventory {
  requireProfile(descriptor(unique(parts, 1), budget, true));
  const nodes = new Map<bigint, Node>();
  const adjacency = new Map<bigint, Set<bigint>>();
  let connections = 0;
  for (const field of parts.filter(part => part.fieldNumber === 3)) {
    const nodeParts = parse(field, budget), identity = integer(unique(nodeParts, 1));
    requireProfile(identity !== undefined && !nodes.has(identity));
    budget.nodes += 1;
    if (budget.nodes > 20_000) throw new Error('Graph node inspection limit exceeded.');
    const ports = nodeParts.filter(part => part.fieldNumber === 4).map(pin => {
      const pinParts = parse(pin, budget);
      const shell = signature(unique(pinParts, 1), budget), kernel = signature(unique(pinParts, 2), budget);
      const edges = pinParts.filter(part => part.fieldNumber === 5).map(edge => readEdge(edge, budget));
      connections += edges.length;
      if (edges.length) {
        requireProfile(shell && kernel && shell.kind === kernel.kind && [2n, 3n].includes(shell.kind));
        requireProfile(shell.kind !== 3n || edges.length === 1);
        requireProfile(edges.every(edge => edge.shell.kind === (shell.kind === 3n ? 4n : 1n) && edge.kernel.kind === edge.shell.kind));
      }
      return { field: pin, parts: pinParts, shell, kernel, edges };
    });
    const shellPorts = new Map<string, Port[]>(), kernelCounts = new Map<string, number>();
    const missingKernelKinds = new Set<bigint>();
    let unreadableShell = false;
    for (const port of ports) {
      if (!port.shell) unreadableShell = true;
      else {
        const key = signatureKey(port.shell), matches = shellPorts.get(key) ?? [];
        matches.push(port);
        shellPorts.set(key, matches);
        if (!port.kernel) missingKernelKinds.add(port.shell.kind);
      }
      if (port.kernel) {
        const key = signatureKey(port.kernel);
        kernelCounts.set(key, (kernelCounts.get(key) ?? 0) + 1);
      }
    }
    nodes.set(identity, { identity, basic: basicNode(nodeParts, budget), ports, shellPorts, kernelCounts, unreadableShell, missingKernelKinds });
    adjacency.set(identity, new Set(ports.filter(port => port.shell?.kind === 3n).flatMap(port => port.edges.map(edge => edge.target))));
  }
  for (const node of nodes.values()) for (const port of node.ports) for (const edge of port.edges) requireProfile(nodes.has(edge.target));
  return { nodes, adjacency, connections };
}
function unambiguousStaticPort(node: Node, port: Port, kind: bigint): boolean {
  return node.basic && port.shell?.kind === kind && port.kernel?.kind === kind
    && bytesEqual(port.shell.bytes, port.kernel.bytes)
    && node.shellPorts.get(signatureKey(port.shell))?.length === 1
    && node.kernelCounts.get(signatureKey(port.kernel)) === 1
    && !node.unreadableShell && !node.missingKernelKinds.has(kind);
}
function supportedValue(field: WireField | undefined, type: bigint, budget: NativeRewireBudget, valueBudget: GameplayValueReadBudget): boolean {
  if (!field) return true;
  if (decodeGameplayGraphValue(field, type, valueBudget) !== undefined) return true;
  if (field.wireType !== 2 || field.value.length > 256 * 1024) return false;
  const parts = parse(field, budget);
  if (shape(parts) !== '1:0,2:0,110:2' || integer(parts[0]) !== 10000n || integer(parts[1]) !== 1n) return false;
  const wrapper = parse(parts[2]!, budget);
  if (!['2:2', '1:0,2:2'].includes(shape(wrapper))) return false;
  const chosen = wrapper.length === 2 ? integer(wrapper[0]) : 0n;
  if (chosen === undefined || ![0n, 1n, 2n, 4n, 5n, 6n].includes(chosen)) return false;
  const actual = wrapper.at(-1)!;
  if (decodeGameplayGraphValue(actual, type, valueBudget) === undefined) return false;
  const expectedWrapper = encodeBytesField(110, concatenateBytes([
    ...(wrapper.length === 2 ? [encodeUnsignedField(1, chosen)] : []), actual.encoded,
  ]));
  return bytesEqual(field.encoded, encodeBytesField(field.fieldNumber, concatenateBytes([
    encodeUnsignedField(1, 10000n), encodeUnsignedField(2, 1n), expectedWrapper,
  ])));
}
function explicitOutput(graph: Inventory, edge: Edge, type: bigint): boolean {
  const node = graph.nodes.get(edge.target);
  if (!node || !bytesEqual(edge.shell.bytes, edge.kernel.bytes) || edge.shell.kind !== 4n) return false;
  const matches = node.shellPorts.get(signatureKey(edge.shell)) ?? [];
  if (matches.length !== 1) return false;
  const port = matches[0]!;
  return unambiguousStaticPort(node, port, 4n) && bytesEqual(port.shell!.bytes, edge.shell.bytes)
    && bytesEqual(port.kernel!.bytes, edge.kernel.bytes) && ['1:2,2:2,4:0', '1:2,2:2,3:2,4:0'].includes(shape(port.parts))
    && integer(unique(port.parts, 4)) === type && bytesEqual(edge.field.encoded, encodeBytesField(5, concatenateBytes([
      encodeUnsignedField(1, edge.target), encodeBytesField(2, edge.shell.bytes), encodeBytesField(3, edge.kernel.bytes),
    ])));
}
function inputPortProfile(graph: Inventory, node: Node, port: Port, budget: NativeRewireBudget, valueBudget: GameplayValueReadBudget): InputPortProfile | undefined {
  if (!unambiguousStaticPort(node, port, 3n) || port.edges.length > 1
    || !['1:2,2:2,4:0', '1:2,2:2,3:2,4:0', '1:2,2:2,4:0,5:2', '1:2,2:2,3:2,4:0,5:2'].includes(shape(port.parts))) return undefined;
  const type = integer(unique(port.parts, 4)), edge = port.edges[0], literal = unique(port.parts, 3);
  if (type === undefined || !primitiveTypes.has(type) || (edge && !explicitOutput(graph, edge, type))
    || !supportedValue(literal, type, budget, valueBudget)) return undefined;
  return { ...(edge ? { edge } : {}), type, hasLiteral: literal !== undefined };
}
function inputConnection(graph: Inventory, node: Node, port: Port, budget: NativeRewireBudget, valueBudget: GameplayValueReadBudget): InputConnection | undefined {
  const profile = inputPortProfile(graph, node, port, budget, valueBudget);
  return profile?.edge ? { edge: profile.edge, type: profile.type } : undefined;
}
function connectionKey(connection: InputConnection): string {
  return connection.type + ':' + connection.edge.field.encoded.join(',');
}
function chargeWork(budget: NativeRewireBudget): void {
  budget.rewireWork = (budget.rewireWork ?? 0) + 1;
  if (budget.rewireWork > 2_000_000) throw new Error('Graph rewire dependency work limit exceeded.');
}
function reaches(graph: Inventory, start: bigint, target: bigint, budget: NativeRewireBudget): boolean {
  const pending = [start], visited = new Set<bigint>();
  while (pending.length) {
    chargeWork(budget);
    const current = pending.pop()!;
    if (current === target) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of graph.adjacency.get(current) ?? []) {
      chargeWork(budget);
      if (!visited.has(next)) pending.push(next);
    }
  }
  return false;
}
function changedPort(original: WireField, edited: WireField, budget: NativeRewireBudget): boolean {
  const first = parse(original, budget), second = parse(edited, budget);
  const connection = unique(first, 5), next = unique(second, 5);
  requireProfile(connection || next);
  requireProfile((!connection || connection.wireType === 2) && (!next || next.wireType === 2));
  requireProfile(!connection || !next || !bytesEqual(connection.encoded, next.encoded));
  const retained = first.filter(field => field !== connection);
  const expected = replaceLengthDelimitedPayload(original, concatenateBytes([
    ...retained.map(field => field.encoded), ...(next ? [next.encoded] : []),
  ]));
  return bytesEqual(expected, edited.encoded);
}
function locateReplacements(original: WireField, edited: WireField, budget: NativeRewireBudget): Replacement[] {
  const first = parse(original, budget), second = parse(edited, budget);
  requireProfile(first.length === second.length);
  const replacements: Replacement[] = [];
  const reconstructed = first.map((field, ordinal) => {
    const next = second[ordinal]!;
    if (bytesEqual(field.encoded, next.encoded)) return field.encoded;
    requireProfile(field.fieldNumber === 3 && next.fieldNumber === 3);
    const previousNode = parse(field, budget), nextNode = parse(next, budget);
    const identity = integer(unique(previousNode, 1));
    requireProfile(identity !== undefined && previousNode.length === nextNode.length);
    let portOrdinal = -1;
    const nodeBytes = previousNode.map((part, partOrdinal) => {
      if (part.fieldNumber === 4) portOrdinal += 1;
      const nextPart = nextNode[partOrdinal]!;
      if (bytesEqual(part.encoded, nextPart.encoded)) return part.encoded;
      requireProfile(part.fieldNumber === 4 && nextPart.fieldNumber === 4 && changedPort(part, nextPart, budget));
      replacements.push({ node: identity, portOrdinal, original: part, edited: nextPart });
      requireProfile(replacements.length <= 256);
      return nextPart.encoded;
    });
    const reconstructedNode = replaceLengthDelimitedPayload(field, concatenateBytes(nodeBytes));
    requireProfile(bytesEqual(reconstructedNode, next.encoded));
    return reconstructedNode;
  });
  requireProfile(replacements.length > 0 && bytesEqual(replaceLengthDelimitedPayload(original, concatenateBytes(reconstructed)), edited.encoded));
  return replacements;
}

/** A connection-only edit may reuse an explicit typed destination already witnessed in the same graph. */
export function inspectNativeDataRewire(original: WireField, edited: WireField, budget: NativeRewireBudget): NativeRewireSummary | undefined {
  try {
    const replacements = locateReplacements(original, edited, budget);
    const before = inventory(parse(original, budget), budget), after = inventory(parse(edited, budget), budget);
    requireProfile(before.nodes.size === after.nodes.size);
    const valueBudget = createGameplayValueReadBudget();
    const witnesses = new Map<string, Set<bigint>>();
    for (const node of before.nodes.values()) for (const port of node.ports) {
      const connection = inputConnection(before, node, port, budget, valueBudget);
      if (!connection) continue;
      const key = connectionKey(connection), owners = witnesses.get(key) ?? new Set<bigint>();
      owners.add(node.identity);
      witnesses.set(key, owners);
    }
    for (const replacement of replacements) {
      const previousNode = before.nodes.get(replacement.node), nextNode = after.nodes.get(replacement.node);
      requireProfile(previousNode && nextNode);
      const previousPort = previousNode.ports[replacement.portOrdinal], nextPort = nextNode.ports[replacement.portOrdinal];
      requireProfile(previousPort && nextPort && bytesEqual(previousPort.field.encoded, replacement.original.encoded)
        && bytesEqual(nextPort.field.encoded, replacement.edited.encoded));
      const previous = inputPortProfile(before, previousNode, previousPort, budget, valueBudget);
      const next = inputPortProfile(after, nextNode, nextPort, budget, valueBudget);
      requireProfile(previous && next && previous.type === next.type);
      if (previous.edge && next.edge) {
        requireProfile(previous.edge.target !== next.edge.target || !sameSignature(previous.edge.shell, next.edge.shell));
      }
      if (next.edge) {
        requireProfile([...witnesses.get(connectionKey({ type: next.type, edge: next.edge })) ?? []].some(owner => owner !== replacement.node));
        requireProfile(!reaches(after, next.edge.target, replacement.node, budget));
      } else {
        requireProfile(previous.edge && next.hasLiteral);
      }
    }
    return { nodes: before.nodes.size, connections: before.connections,
      ...(before.connections !== after.connections ? { nextConnections: after.connections } : {}),
      changedNodes: new Set(replacements.map(replacement => replacement.node)).size, changedConnections: replacements.length };
  } catch (error) {
    if (error instanceof UnsupportedRewire) return undefined;
    throw error;
  }
}
