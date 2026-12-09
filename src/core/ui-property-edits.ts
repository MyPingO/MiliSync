import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type UiPropertyKind = 'scale' | 'anchor-min' | 'anchor-max' | 'position' | 'size' | 'pivot';
export type UiPropertyTuple = readonly [number, number] | readonly [number, number, number];
export type UiPropertyPlatform = 0 | 1 | 2 | 3;
export interface UiPropertySite {
  identity: string;
  nodeIdentity: string;
  nodeName: string;
  platform: UiPropertyPlatform;
  kind: UiPropertyKind;
  value: UiPropertyTuple;
  path: number[];
  encoded: Uint8Array;
  contextFingerprint: string;
}
export interface UiPropertyEdit { original: UiPropertySite; edited: UiPropertySite }
export const uiPropertyLimits = Object.freeze({
  inputBytes: 64 * 1024 * 1024, combinedInputBytes: 128 * 1024 * 1024,
  parsedFields: 2_000_000, nodes: 20_000, slots: 100_000, references: 500_000,
  sites: 100_000, edits: 2_048, nameBytes: 1_024,
});

interface Budget { fields: number; slots: number; references: number }
interface LocatedField { field: WireField; path: number[] }
interface UiNode { location: LocatedField; parts: LocatedField[]; identity: string; parent: string; children: string[] }
interface PendingSite extends Omit<UiPropertySite, 'contextFingerprint'> {}
interface RewriteNode { replacement?: Uint8Array; children: Map<number, RewriteNode> }
const properties: readonly { kind: UiPropertyKind; number: number; coordinates: readonly number[] }[] = [
  { kind: 'scale', number: 501, coordinates: [1, 2, 3] },
  { kind: 'anchor-min', number: 502, coordinates: [501, 502] },
  { kind: 'anchor-max', number: 503, coordinates: [501, 502] },
  { kind: 'position', number: 504, coordinates: [501, 502] },
  { kind: 'size', number: 505, coordinates: [501, 502] },
  { kind: 'pivot', number: 506, coordinates: [501, 502] },
];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
class UnsupportedLayout extends Error {}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function parse(bytes: Uint8Array, budget: Budget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.fields += fields.length;
  requireCondition(budget.fields <= uiPropertyLimits.parsedFields, 'UI property inspection exceeded its parsed-field limit.');
  return fields;
}
function parts(location: LocatedField, budget: Budget): LocatedField[] {
  requireCondition(location.field.wireType === 2, 'Expected a UI message.');
  return parse(location.field.value, budget).map((field, ordinal) => ({ field, path: [...location.path, ordinal] }));
}
function single(fields: readonly LocatedField[], number: number): LocatedField | undefined {
  const matches = fields.filter(location => location.field.fieldNumber === number);
  requireCondition(matches.length <= 1, 'Duplicate UI field ' + number + ' is ambiguous.');
  return matches[0];
}
function integer(location: LocatedField | undefined, required = true): bigint | undefined {
  if (!location && !required) return undefined;
  requireCondition(location?.field.wireType === 0, 'Missing or unsupported UI integer.');
  const value = readUnsignedValue(location.field);
  requireCondition(value <= 0xffffffffn, 'UI integer exceeds the supported unsigned range.');
  return value;
}
function requiredMessage(fields: readonly LocatedField[], number: number): LocatedField {
  const location = single(fields, number);
  requireCondition(location?.field.wireType === 2, 'Missing or unsupported UI message.');
  return location;
}
function supportedShape(fields: readonly LocatedField[], types: ReadonlyMap<number, number>, repeated: readonly number[] = []): void {
  const seen = new Set<number>();
  for (const { field } of fields) {
    if (types.get(field.fieldNumber) !== field.wireType) throw new UnsupportedLayout();
    requireCondition(repeated.includes(field.fieldNumber) || !seen.has(field.fieldNumber), 'Duplicate UI layout field is ambiguous.');
    seen.add(field.fieldNumber);
  }
}
function shape(fields: readonly LocatedField[]): string {
  return fields.map(({ field }) => field.fieldNumber + ':' + field.wireType).join(',');
}
function addReference(budget: Budget): void {
  budget.references += 1;
  requireCondition(budget.references <= uiPropertyLimits.references, 'UI hierarchy reference limit exceeded.');
}
function identities(location: LocatedField, budget: Budget): string[] {
  const values: string[] = [];
  const accept = (value: bigint) => {
    requireCondition(value > 0n && value <= 0xffffffffn, 'Unsupported UI hierarchy identity.');
    addReference(budget);
    values.push(String(value));
  };
  if (location.field.wireType === 0) accept(readUnsignedValue(location.field));
  else {
    requireCondition(location.field.wireType === 2, 'Unsupported UI hierarchy list.');
    let value = 0n, shift = 0n;
    for (const byte of location.field.value) {
      requireCondition(shift < 35n, 'UI hierarchy identity is too long.');
      value |= BigInt(byte & 127) << shift;
      if ((byte & 128) === 0) { accept(value); value = 0n; shift = 0n; }
      else shift += 7n;
    }
    requireCondition(shift === 0n, 'UI hierarchy identity is truncated.');
  }
  return values;
}
function validateForest(nodes: readonly UiNode[], roots: readonly string[]): void {
  const indexed = new Map<string, UiNode>();
  for (const node of nodes) {
    requireCondition(!indexed.has(node.identity), 'Duplicate UI control identity is ambiguous.');
    indexed.set(node.identity, node);
  }
  const rootSet = new Set(roots);
  requireCondition(rootSet.size === roots.length, 'Duplicate UI root identity is ambiguous.');
  for (const identity of roots) requireCondition(indexed.get(identity)?.parent === '0', 'A UI root is unresolved or has a parent.');
  const childSets = new Map<string, Set<string>>();
  for (const node of nodes) {
    const children = new Set(node.children);
    requireCondition(children.size === node.children.length, 'Duplicate UI child identity is ambiguous.');
    childSets.set(node.identity, children);
    for (const child of children) requireCondition(indexed.get(child)?.parent === node.identity, 'UI child and parent links are not reciprocal.');
  }
  for (const node of nodes) {
    if (node.parent === '0') requireCondition(rootSet.has(node.identity), 'A UI root is not declared.');
    else requireCondition(childSets.get(node.parent)?.has(node.identity), 'UI parent and child links are not reciprocal.');
  }
  const complete = new Set<string>();
  for (const node of nodes) {
    const visiting = new Set<string>();
    let current: UiNode | undefined = node;
    while (current && !complete.has(current.identity)) {
      requireCondition(!visiting.has(current.identity), 'UI hierarchy contains a cycle.');
      visiting.add(current.identity);
      current = current.parent === '0' ? undefined : indexed.get(current.parent);
    }
    for (const identity of visiting) complete.add(identity);
  }
}
function decodeVector(field: WireField, kind: UiPropertyKind, budget: Budget): UiPropertyTuple {
  const profile = properties.find(property => property.kind === kind);
  requireCondition(profile && field.fieldNumber === profile.number && field.wireType === 2, 'Unsupported UI property vector.');
  const coordinates = parse(field.value, budget);
  const found = new Map<number, number>();
  for (const coordinate of coordinates) {
    requireCondition(profile.coordinates.includes(coordinate.fieldNumber) && coordinate.wireType === 5
      && !found.has(coordinate.fieldNumber), 'UI vector contains unsupported or duplicate coordinates.');
    const value = readFloat32Value(coordinate);
    requireCondition(Number.isFinite(value) && bytesEqual(coordinate.encoded, encodeFloat32Field(coordinate.fieldNumber, value)), 'UI coordinates must be finite exact float32 values.');
    found.set(coordinate.fieldNumber, value);
  }
  requireCondition(bytesEqual(field.encoded, encodeBytesField(profile.number, field.value)), 'Unsupported UI vector framing.');
  const values = profile.coordinates.map(number => found.get(number) ?? 0);
  return values as unknown as UiPropertyTuple;
}
function normalizeLayout(node: UiNode, slot: LocatedField, slotParts: LocatedField[], nodeName: string, budget: Budget): { encoded: Uint8Array; sites: PendingSite[] } {
  const sites: PendingSite[] = [];
  supportedShape(slotParts, new Map([[11, 2], [501, 0], [502, 0], [503, 2]]));
  const placeholder = parts(requiredMessage(slotParts, 11), budget);
  if (shape(placeholder) !== '12:2,501:0' || integer(placeholder[1]) !== 2n || placeholder[0]!.field.value.length !== 0) throw new UnsupportedLayout();
  const detailsLocation = requiredMessage(slotParts, 503), details = parts(detailsLocation, budget);
  supportedShape(details, new Map([[13, 2], [501, 0], [502, 0], [503, 0], [504, 2]]));
  if (integer(single(details, 501)) !== 4n || integer(single(details, 502)) !== 12n || integer(single(details, 503)) !== 1n) throw new UnsupportedLayout();
  const selfReference = parts(requiredMessage(details, 504), budget);
  if (shape(selfReference) !== '2:0,3:0,4:0' || integer(selfReference[0]) !== 1n || integer(selfReference[1]) !== 8n
    || String(integer(selfReference[2])) !== node.identity) throw new UnsupportedLayout();
  const transformLocation = requiredMessage(details, 13), transform = parts(transformLocation, budget);
  if (shape(transform) !== '12:2,501:0' || integer(transform[1]) !== 2n) throw new UnsupportedLayout();
  const platformCollectionLocation = requiredMessage(transform, 12), platformCollection = parts(platformCollectionLocation, budget);
  supportedShape(platformCollection, new Map([[501, 2], [502, 0], [503, 0], [504, 0], [505, 0], [506, 0]]), [501]);
  const platforms = platformCollection.filter(location => location.field.fieldNumber === 501);
  if (platforms.length !== 4) throw new UnsupportedLayout();
  const seenPlatforms = new Set<number>();
  const platformReplacements = new Map<LocatedField, Uint8Array>();
  for (const [ordinal, platformLocation] of platforms.entries()) {
    const platformParts = parts(platformLocation, budget);
    supportedShape(platformParts, new Map([[501, 0], [502, 2]]));
    const platform = Number(integer(single(platformParts, 501), false) ?? 0n);
    requireCondition(!seenPlatforms.has(platform), 'Duplicate UI platform identity is ambiguous.');
    seenPlatforms.add(platform);
    if (platform !== ordinal) throw new UnsupportedLayout();
    const rectangleLocation = requiredMessage(platformParts, 502), rectangle = parts(rectangleLocation, budget);
    supportedShape(rectangle, new Map([[501, 2], [502, 2], [503, 2], [504, 2], [505, 2], [506, 2], [507, 0], [508, 2]]));
    requiredMessage(rectangle, 508);
    const replacements = new Map<LocatedField, Uint8Array>();
    for (const property of properties) {
      const vector = requiredMessage(rectangle, property.number);
      const value = decodeVector(vector.field, property.kind, budget);
      sites.push({ identity: JSON.stringify(['ui-property', node.identity, platform, property.kind]),
        nodeIdentity: node.identity, nodeName, platform: platform as UiPropertyPlatform, kind: property.kind,
        value, path: vector.path, encoded: vector.field.encoded.slice() });
      replacements.set(vector, encodeBytesField(property.number, new Uint8Array()));
    }
    const normalizedRectangle = replaceLengthDelimitedPayload(rectangleLocation.field, concatenateBytes(rectangle.map(location => replacements.get(location) ?? location.field.encoded)));
    const normalizedPlatform = replaceLengthDelimitedPayload(platformLocation.field, concatenateBytes(platformParts.map(location => location === rectangleLocation ? normalizedRectangle : location.field.encoded)));
    platformReplacements.set(platformLocation, normalizedPlatform);
  }
  const normalizedCollection = replaceLengthDelimitedPayload(platformCollectionLocation.field, concatenateBytes(platformCollection.map(location => platformReplacements.get(location) ?? location.field.encoded)));
  const normalizedTransform = replaceLengthDelimitedPayload(transformLocation.field, concatenateBytes(transform.map(location => location === platformCollectionLocation ? normalizedCollection : location.field.encoded)));
  const normalizedDetails = replaceLengthDelimitedPayload(detailsLocation.field, concatenateBytes(details.map(location => location === transformLocation ? normalizedTransform : location.field.encoded)));
  return { encoded: replaceLengthDelimitedPayload(slot.field, concatenateBytes(slotParts.map(location => location === detailsLocation ? normalizedDetails : location.field.encoded))), sites };
}
function rootSnapshot(bytes: Uint8Array) {
  requireCondition(bytes instanceof Uint8Array && bytes.byteLength <= uiPropertyLimits.inputBytes, 'UI property input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'UI property merging requires a GIL.');
  const budget: Budget = { fields: 0, slots: 0, references: 0 };
  const roots = parse(container.payload, budget);
  const matching = roots.filter(field => field.fieldNumber === 9);
  requireCondition(matching.length <= 1 && matching.every(field => field.wireType === 2), 'Duplicate or unsupported UI root collection.');
  return { container, roots, root: matching[0], budget };
}
function inspectSnapshot(snapshot: ReturnType<typeof rootSnapshot>, normalizedRootOutput?: (root: Uint8Array) => void, collectSites = true): UiPropertySite[] {
  const { root, budget } = snapshot;
  if (!root) return [];
  const section = parts({ field: root, path: [] }, budget);
  const declaredRoots = section.filter(location => location.field.fieldNumber === 501).flatMap(location => identities(location, budget));
  const nodes: UiNode[] = [];
  for (const location of section.filter(candidate => candidate.field.fieldNumber === 502)) {
    requireCondition(nodes.length < uiPropertyLimits.nodes, 'UI control count exceeds the supported limit.');
    const nodeParts = parts(location, budget);
    const identity = integer(single(nodeParts, 501))!;
    requireCondition(identity !== 0n, 'UI control identity is missing.');
    const parent = integer(single(nodeParts, 504), false) ?? 0n;
    if (parent !== 0n) addReference(budget);
    const children = nodeParts.filter(candidate => candidate.field.fieldNumber === 503).flatMap(candidate => identities(candidate, budget));
    nodes.push({ location, parts: nodeParts, identity: String(identity), parent: String(parent), children });
  }
  validateForest(nodes, declaredRoots);
  const pending: PendingSite[] = [];
  let siteCount = 0;
  const nodeReplacements = new Map<LocatedField, Uint8Array>();
  for (const node of nodes) {
    const slots = node.parts.filter(location => location.field.fieldNumber === 505).map(location => ({ location, parts: parts(location, budget) }));
    budget.slots += slots.length;
    requireCondition(budget.slots <= uiPropertyLimits.slots, 'UI slot count exceeds the supported limit.');
    const indexed = new Map<string, typeof slots[number]>();
    for (const slot of slots) {
      const identity = integer(single(slot.parts, 501)), type = integer(single(slot.parts, 502));
      const key = identity + ':' + type;
      requireCondition(!indexed.has(key), 'Duplicate UI slot identity is ambiguous.');
      indexed.set(key, slot);
    }
    const nameSlot = indexed.get('2:15');
    let nodeName = 'UI control';
    if (nameSlot) {
      const nameParts = parts(requiredMessage(nameSlot.parts, 12), budget);
      const name = single(nameParts, 501)?.field;
      requireCondition(!name || name.wireType === 2, 'Unsupported UI control name.');
      requireCondition(!name || name.value.byteLength <= uiPropertyLimits.nameBytes, 'UI control name exceeds 1,024 UTF-8 bytes.');
      nodeName = name ? decoder.decode(name.value) : '';
    }
    const layout = indexed.get('1:12');
    if (!layout) continue;
    try {
      const normalized = normalizeLayout(node, layout.location, layout.parts, nodeName, budget);
      siteCount += normalized.sites.length;
      requireCondition(siteCount <= uiPropertyLimits.sites, 'UI property inventory exceeds its site limit.');
      if (collectSites) pending.push(...normalized.sites);
      nodeReplacements.set(node.location, replaceLengthDelimitedPayload(node.location.field, concatenateBytes(node.parts.map(location => location === layout.location ? normalized.encoded : location.field.encoded))));
    } catch (error) {
      if (!(error instanceof UnsupportedLayout)) throw error;
    }
  }
  const normalizedRoot = replaceLengthDelimitedPayload(root, concatenateBytes(section.map(location => nodeReplacements.get(location) ?? location.field.encoded)));
  normalizedRootOutput?.(normalizedRoot);
  const contextFingerprint = sha256Fingerprint(normalizedRoot);
  return pending.map(site => ({ ...site, contextFingerprint }));
}

/** Inspect only the existing four-platform numeric layout profile; unknown payloads remain inert. */
export function inspectUiProperties(bytes: Uint8Array): UiPropertySite[] {
  return inspectSnapshot(rootSnapshot(bytes));
}
/** Build read-only context with only the already admitted layout vectors replaced by placeholders. */
export function normalizeUiPropertyRoot(bytes: Uint8Array): Uint8Array | undefined {
  let normalizedRoot: Uint8Array | undefined;
  inspectSnapshot(rootSnapshot(bytes), root => { normalizedRoot = root; }, false);
  return normalizedRoot;
}
export function sameUiPropertyContext(first: UiPropertySite, second: UiPropertySite): boolean {
  return first.identity === second.identity && first.nodeIdentity === second.nodeIdentity && first.nodeName === second.nodeName
    && first.platform === second.platform && first.kind === second.kind && first.contextFingerprint === second.contextFingerprint
    && first.path.length === second.path.length && first.path.every((ordinal, index) => ordinal === second.path[index]);
}
export function sameUiPropertyEncoding(first: UiPropertySite, second: UiPropertySite): boolean {
  return sameUiPropertyContext(first, second) && bytesEqual(first.encoded, second.encoded);
}
function sameValues(first: readonly number[], second: readonly number[]): boolean {
  return first.length === second.length && first.every((value, index) => Object.is(value, second[index]));
}
function validateSite(site: UiPropertySite): void {
  requireCondition(site && typeof site === 'object' && typeof site.nodeIdentity === 'string' && /^[1-9][0-9]*$/.test(site.nodeIdentity)
    && site.nodeIdentity.length <= 10 && BigInt(site.nodeIdentity) <= 0xffffffffn && typeof site.nodeName === 'string'
    && new TextEncoder().encode(site.nodeName).byteLength <= uiPropertyLimits.nameBytes
    && [0, 1, 2, 3].includes(site.platform) && properties.some(property => property.kind === site.kind)
    && site.identity === JSON.stringify(['ui-property', site.nodeIdentity, site.platform, site.kind])
    && typeof site.contextFingerprint === 'string' && /^[0-9a-f]{64}$/.test(site.contextFingerprint)
    && Array.isArray(site.path) && site.path.length === 8 && site.path.every(ordinal => Number.isSafeInteger(ordinal) && ordinal >= 0 && ordinal < 100_000)
    && site.encoded instanceof Uint8Array && site.encoded.byteLength <= 64 && Array.isArray(site.value), 'Invalid UI property site.');
  const budget: Budget = { fields: 0, slots: 0, references: 0 };
  const encoded = parse(site.encoded, budget);
  requireCondition(encoded.length === 1 && sameValues(decodeVector(encoded[0]!, site.kind, budget), site.value), 'UI property value does not match its exact vector encoding.');
}
export function validateUiPropertyEdit(provided: UiPropertyEdit): UiPropertyEdit {
  const edit = structuredClone(provided);
  requireCondition(edit && typeof edit === 'object', 'Invalid UI property edit.');
  validateSite(edit.original);
  validateSite(edit.edited);
  requireCondition(sameUiPropertyContext(edit.original, edit.edited) && !bytesEqual(edit.original.encoded, edit.edited.encoded), 'UI property context changed or its vector is unchanged.');
  return edit;
}
function replaceProperties(bytes: Uint8Array, replacements: readonly { path: readonly number[]; encoded: Uint8Array }[]): Uint8Array {
  if (replacements.length === 0) return bytes.slice();
  const snapshot = rootSnapshot(bytes);
  requireCondition(snapshot.root, 'The UI root is missing.');
  const tree: RewriteNode = { children: new Map() };
  for (const replacement of replacements) {
    let current = tree;
    for (const ordinal of replacement.path) {
      requireCondition(current.replacement === undefined, 'Overlapping UI property paths.');
      let next = current.children.get(ordinal);
      if (!next) { next = { children: new Map() }; current.children.set(ordinal, next); }
      current = next;
    }
    requireCondition(current.replacement === undefined && current.children.size === 0, 'Duplicate UI property paths.');
    current.replacement = replacement.encoded;
  }
  const rewrite = (field: WireField, changes: RewriteNode): Uint8Array => {
    if (changes.replacement) return changes.replacement;
    requireCondition(field.wireType === 2, 'Unsupported UI property rewrite path.');
    const children = parse(field.value, snapshot.budget);
    requireCondition([...changes.children.keys()].every(ordinal => ordinal < children.length), 'A UI property path no longer exists.');
    return replaceLengthDelimitedPayload(field, concatenateBytes(children.map((child, ordinal) => {
      const replacement = changes.children.get(ordinal);
      return replacement ? rewrite(child, replacement) : child.encoded;
    })));
  };
  const root = rewrite(snapshot.root, tree);
  const output = writeContainer(snapshot.container, concatenateBytes(snapshot.roots.map(field => field === snapshot.root ? root : field.encoded)));
  requireCondition(output.byteLength <= uiPropertyLimits.inputBytes, 'Merged UI output exceeds 64 MiB.');
  return output;
}
/** Extract exact UI vector edits only when the untouched control retained the complete baseline UI. */
export function stripUiPropertyEdits(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array): { stripped: Uint8Array; edits: UiPropertyEdit[] } {
  requireCondition([baseline, control, edited].every(bytes => bytes instanceof Uint8Array && bytes.byteLength <= uiPropertyLimits.inputBytes), 'UI property input exceeds 64 MiB.');
  requireCondition(baseline.byteLength + control.byteLength + edited.byteLength <= uiPropertyLimits.combinedInputBytes, 'UI inputs exceed their combined byte limit.');
  const originalSnapshot = rootSnapshot(control), editedSnapshot = rootSnapshot(edited);
  if ((!originalSnapshot.root && !editedSnapshot.root) || (originalSnapshot.root && editedSnapshot.root && bytesEqual(originalSnapshot.root.encoded, editedSnapshot.root.encoded))) {
    return { stripped: edited.slice(), edits: [] };
  }
  const baselineSnapshot = rootSnapshot(baseline);
  requireCondition(originalSnapshot.root && editedSnapshot.root && baselineSnapshot.root
    && bytesEqual(originalSnapshot.root.encoded, baselineSnapshot.root.encoded), 'UI properties require the entire untouched-control UI to match the shared baseline.');
  const before = inspectSnapshot(originalSnapshot), after = inspectSnapshot(editedSnapshot);
  requireCondition(before.length === after.length && before.every((site, ordinal) => sameUiPropertyContext(site, after[ordinal]!)), 'Unsupported UI identity, hierarchy, binding, style, platform or opaque property change.');
  const edits: UiPropertyEdit[] = [];
  for (const [ordinal, original] of before.entries()) {
    const next = after[ordinal]!;
    if (!bytesEqual(original.encoded, next.encoded)) edits.push({ original, edited: next });
  }
  requireCondition(edits.length > 0 && edits.length <= uiPropertyLimits.edits, 'No supported UI vector changes were found, or their edit limit was exceeded.');
  const stripped = replaceProperties(edited, edits.map(edit => ({ path: edit.edited.path, encoded: edit.original.encoded })));
  const strippedRoot = rootSnapshot(stripped).root;
  requireCondition(strippedRoot && bytesEqual(strippedRoot.encoded, originalSnapshot.root.encoded), 'UI stripping left unsupported changes or altered field framing.');
  requireCondition(bytesEqual(replaceProperties(stripped, edits.map(edit => edit.edited)), edited), 'UI changes did not reconstruct the original edited file exactly.');
  return { stripped, edits };
}
/** Apply reviewed tuples and prove that reversing their exact bytes restores the complete input. */
export function applyUiPropertyEdits(bytes: Uint8Array, provided: readonly UiPropertyEdit[]): Uint8Array {
  if (provided.length === 0) return bytes.slice();
  requireCondition(provided.length <= uiPropertyLimits.edits, 'Too many combined UI property edits.');
  const edits = provided.map(validateUiPropertyEdit);
  requireCondition(new Set(edits.map(edit => edit.original.identity)).size === edits.length, 'Duplicate UI property edit.');
  const before = new Map(inspectUiProperties(bytes).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = before.get(edit.original.identity);
    requireCondition(actual && sameUiPropertyEncoding(actual, edit.original), 'The resolved merge changed a UI property or its preserved context.');
  }
  const output = replaceProperties(bytes, edits.map(edit => edit.edited));
  const after = new Map(inspectUiProperties(output).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = after.get(edit.edited.identity);
    requireCondition(actual && sameUiPropertyEncoding(actual, edit.edited), 'UI output failed exact property verification.');
  }
  requireCondition(bytesEqual(replaceProperties(output, edits.map(edit => edit.original)), bytes), 'UI output changed unrelated bytes.');
  return output;
}
