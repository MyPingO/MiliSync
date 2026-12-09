import { normalizeUiPropertyRoot } from './ui-property-edits.ts';
import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type UiContentKind = 'text' | 'font-size';
export type UiContentValue = string | number;
export interface UiContentSite {
  identity: string;
  nodeIdentity: string;
  nodeName: string;
  kind: UiContentKind;
  value: UiContentValue;
  path: number[];
  encoded: Uint8Array;
  contextFingerprint: string;
}
export interface UiContentEdit { original: UiContentSite; edited: UiContentSite }
export const uiContentLimits = Object.freeze({
  inputBytes: 64 * 1024 * 1024, combinedInputBytes: 128 * 1024 * 1024,
  parsedFields: 2_000_000, nodes: 20_000, slots: 100_000, sites: 20_000, edits: 2_048,
  nameBytes: 1_024, textBytes: 64 * 1024, totalTextBytes: 4 * 1024 * 1024, maximumFontSize: 512,
});

interface Budget { fields: number; slots: number; textBytes: number }
interface LocatedField { field: WireField; path: number[] }
interface PendingSite extends Omit<UiContentSite, 'contextFingerprint'> {}
interface RewriteNode { replacement?: Uint8Array; children: Map<number, RewriteNode> }
interface Replacement { path: readonly number[]; encoded: Uint8Array }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const textboxScalars = new Set([501, 502, 503, 504, 506, 507, 508, 509, 510, 511, 512, 514, 515]);
class UnsupportedContent extends Error {}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function parse(bytes: Uint8Array, budget: Budget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.fields += fields.length;
  requireCondition(budget.fields <= uiContentLimits.parsedFields, 'UI content inspection exceeded its parsed-field limit.');
  return fields;
}
function parts(location: LocatedField, budget: Budget): LocatedField[] {
  requireCondition(location.field.wireType === 2, 'Expected a UI content message.');
  return parse(location.field.value, budget).map((field, ordinal) => ({ field, path: [...location.path, ordinal] }));
}
function single(fields: readonly LocatedField[], number: number): LocatedField | undefined {
  const matching = fields.filter(location => location.field.fieldNumber === number);
  requireCondition(matching.length <= 1, 'Duplicate UI content field is ambiguous.');
  return matching[0];
}
function integer(location: LocatedField | undefined): bigint {
  requireCondition(location?.field.wireType === 0, 'Missing or unsupported UI content integer.');
  const value = readUnsignedValue(location.field);
  requireCondition(value <= 0xffffffffn, 'UI content integer exceeds the supported unsigned range.');
  return value;
}
function message(fields: readonly LocatedField[], number: number): LocatedField {
  const location = single(fields, number);
  requireCondition(location?.field.wireType === 2, 'Missing or unsupported UI content message.');
  return location;
}
function shape(fields: readonly LocatedField[]): string {
  return fields.map(({ field }) => field.fieldNumber + ':' + field.wireType).join(',');
}
function decodeContent(field: WireField, kind: UiContentKind, budget: Budget): UiContentValue {
  if (kind === 'font-size') {
    requireCondition(field.fieldNumber === 502 && field.wireType === 0, 'Unsupported UI font-size field.');
    const value = readUnsignedValue(field);
    requireCondition(value >= 1n && value <= BigInt(uiContentLimits.maximumFontSize)
      && bytesEqual(field.encoded, encodeUnsignedField(502, value)), 'UI font size must be a canonical integer between 1 and 512.');
    return Number(value);
  }
  requireCondition(field.fieldNumber === 505 && field.wireType === 2
    && bytesEqual(field.encoded, encodeBytesField(505, field.value)), 'Unsupported UI text wrapper.');
  const fields = parse(field.value, budget);
  requireCondition(fields.length === 0 || (fields.length === 1 && fields[0]!.fieldNumber === 501 && fields[0]!.wireType === 2), 'Unsupported UI text wrapper fields.');
  const text = fields[0];
  if (!text) return '';
  requireCondition(text.value.byteLength <= uiContentLimits.textBytes, 'UI text exceeds 65,536 UTF-8 bytes.');
  requireCondition(bytesEqual(text.encoded, encodeBytesField(501, text.value)), 'Unsupported UI text framing.');
  budget.textBytes += text.value.byteLength;
  requireCondition(budget.textBytes <= uiContentLimits.totalTextBytes, 'UI content exceeds its total text-byte limit.');
  return decoder.decode(text.value);
}
function rootSnapshot(bytes: Uint8Array) {
  requireCondition(bytes instanceof Uint8Array && bytes.byteLength <= uiContentLimits.inputBytes, 'UI content input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'UI content merging requires a GIL.');
  const budget: Budget = { fields: 0, slots: 0, textBytes: 0 };
  const roots = parse(container.payload, budget);
  const matching = roots.filter(field => field.fieldNumber === 9);
  requireCondition(matching.length <= 1 && matching.every(field => field.wireType === 2), 'Duplicate or unsupported UI root collection.');
  return { container, roots, root: matching[0], budget };
}
function rewriteRoot(root: WireField, replacements: readonly Replacement[], budget: Budget): Uint8Array {
  if (replacements.length === 0) return root.encoded.slice();
  const tree: RewriteNode = { children: new Map() };
  for (const replacement of replacements) {
    let current = tree;
    for (const ordinal of replacement.path) {
      requireCondition(current.replacement === undefined, 'Overlapping UI content paths.');
      let next = current.children.get(ordinal);
      if (!next) { next = { children: new Map() }; current.children.set(ordinal, next); }
      current = next;
    }
    requireCondition(current.replacement === undefined && current.children.size === 0, 'Duplicate UI content paths.');
    current.replacement = replacement.encoded;
  }
  const rewrite = (field: WireField, changes: RewriteNode): Uint8Array => {
    if (changes.replacement) return changes.replacement;
    requireCondition(field.wireType === 2, 'Unsupported UI content rewrite path.');
    const children = parse(field.value, budget);
    requireCondition([...changes.children.keys()].every(ordinal => ordinal < children.length), 'A UI content path no longer exists.');
    return replaceLengthDelimitedPayload(field, concatenateBytes(children.map((child, ordinal) => {
      const replacement = changes.children.get(ordinal);
      return replacement ? rewrite(child, replacement) : child.encoded;
    })));
  };
  return rewrite(root, tree);
}
function contentSites(nodeIdentity: string, nodeName: string, slotParts: LocatedField[], budget: Budget): PendingSite[] {
  if (shape(slotParts) !== '19:2,501:0,502:0,503:2' || message(slotParts, 19).field.value.length !== 0) throw new UnsupportedContent();
  const details = parts(message(slotParts, 503), budget);
  if (shape(details) !== '19:2,501:0,502:0,503:0,504:2' || integer(single(details, 501)) !== 10n
    || integer(single(details, 502)) !== 25n || integer(single(details, 503)) !== 1n) throw new UnsupportedContent();
  const selfReference = parts(message(details, 504), budget);
  if (shape(selfReference) !== '2:0,3:0,4:0' || integer(selfReference[0]) !== 1n || integer(selfReference[1]) !== 8n
    || String(integer(selfReference[2])) !== nodeIdentity) throw new UnsupportedContent();
  const textbox = parts(message(details, 19), budget);
  let previousNumber = 0;
  for (const { field } of textbox) {
    if (field.fieldNumber <= previousNumber || (field.fieldNumber === 505 ? field.wireType !== 2
      : !textboxScalars.has(field.fieldNumber) || field.wireType !== 0)) throw new UnsupportedContent();
    previousNumber = field.fieldNumber;
  }
  const font = single(textbox, 502), text = single(textbox, 505);
  if (!font || !text) throw new UnsupportedContent();
  return ([['font-size', font], ['text', text]] as const).map(([kind, location]) => ({
    identity: JSON.stringify(['ui-content', nodeIdentity, kind]), nodeIdentity, nodeName, kind,
    value: decodeContent(location.field, kind, budget), path: location.path, encoded: location.field.encoded.slice(),
  }));
}
function inspectSnapshot(bytes: Uint8Array, snapshot = rootSnapshot(bytes)): { sites: UiContentSite[]; normalizedLayoutRoot?: Uint8Array; contextFingerprint?: string } {
  const normalizedLayoutRoot = normalizeUiPropertyRoot(bytes);
  const { root, budget } = snapshot;
  if (!root) return { sites: [], normalizedLayoutRoot };
  requireCondition(normalizedLayoutRoot, 'The normalized UI root is missing.');
  const pending: PendingSite[] = [];
  const nodes = parts({ field: root, path: [] }, budget).filter(location => location.field.fieldNumber === 502);
  requireCondition(nodes.length <= uiContentLimits.nodes, 'UI content control count exceeds the supported limit.');
  for (const node of nodes) {
    const nodeParts = parts(node, budget);
    const nodeIdentity = String(integer(single(nodeParts, 501)));
    const slots = nodeParts.filter(location => location.field.fieldNumber === 505).map(location => ({ location, parts: parts(location, budget) }));
    budget.slots += slots.length;
    requireCondition(budget.slots <= uiContentLimits.slots, 'UI content slot count exceeds the supported limit.');
    const indexed = new Map(slots.map(slot => [integer(single(slot.parts, 501)) + ':' + integer(single(slot.parts, 502)), slot]));
    const nameSlot = indexed.get('2:15');
    let nodeName = 'UI control';
    if (nameSlot) {
      const name = single(parts(message(nameSlot.parts, 12), budget), 501)?.field;
      requireCondition(!name || (name.wireType === 2 && name.value.byteLength <= uiContentLimits.nameBytes), 'Unsupported UI control name.');
      nodeName = name ? decoder.decode(name.value) : '';
    }
    const textbox = indexed.get('9:25');
    if (!textbox) continue;
    try {
      pending.push(...contentSites(nodeIdentity, nodeName, textbox.parts, budget));
      requireCondition(pending.length <= uiContentLimits.sites, 'UI content inventory exceeds its site limit.');
    } catch (error) {
      if (!(error instanceof UnsupportedContent)) throw error;
    }
  }
  const normalizedRoot = parse(normalizedLayoutRoot, budget)[0]!;
  const contextFingerprint = sha256Fingerprint(rewriteRoot(normalizedRoot, pending.map(site => ({ path: site.path,
    encoded: site.kind === 'text' ? encodeBytesField(505, new Uint8Array()) : encodeUnsignedField(502, 0n),
  })), budget));
  return { sites: pending.map(site => ({ ...site, contextFingerprint })), normalizedLayoutRoot, contextFingerprint };
}

/** Inspect the observed existing TextBox text and font-size profile without evaluating its content. */
export function inspectUiContent(bytes: Uint8Array): UiContentSite[] { return inspectSnapshot(bytes).sites; }
export function sameUiContentContext(first: UiContentSite, second: UiContentSite): boolean {
  return first.identity === second.identity && first.nodeIdentity === second.nodeIdentity && first.nodeName === second.nodeName
    && first.kind === second.kind && first.contextFingerprint === second.contextFingerprint
    && first.path.length === second.path.length && first.path.every((ordinal, index) => ordinal === second.path[index]);
}
export function sameUiContentEncoding(first: UiContentSite, second: UiContentSite): boolean {
  return sameUiContentContext(first, second) && bytesEqual(first.encoded, second.encoded);
}
function validateSite(site: UiContentSite): void {
  requireCondition(site && typeof site === 'object' && typeof site.nodeIdentity === 'string' && /^[1-9][0-9]*$/.test(site.nodeIdentity)
    && site.nodeIdentity.length <= 10 && BigInt(site.nodeIdentity) <= 0xffffffffn && typeof site.nodeName === 'string'
    && new TextEncoder().encode(site.nodeName).byteLength <= uiContentLimits.nameBytes
    && ['text', 'font-size'].includes(site.kind) && site.identity === JSON.stringify(['ui-content', site.nodeIdentity, site.kind])
    && typeof site.contextFingerprint === 'string' && /^[0-9a-f]{64}$/.test(site.contextFingerprint)
    && Array.isArray(site.path) && site.path.length === 5 && site.path.every(ordinal => Number.isSafeInteger(ordinal) && ordinal >= 0 && ordinal < 100_000)
    && site.encoded instanceof Uint8Array && site.encoded.byteLength <= uiContentLimits.textBytes + 32, 'Invalid UI content site.');
  const budget: Budget = { fields: 0, slots: 0, textBytes: 0 };
  const encoded = parse(site.encoded, budget);
  requireCondition(encoded.length === 1 && Object.is(decodeContent(encoded[0]!, site.kind, budget), site.value), 'UI content value does not match its exact encoding.');
}
export function validateUiContentEdit(provided: UiContentEdit): UiContentEdit {
  const edit = structuredClone(provided);
  requireCondition(edit && typeof edit === 'object', 'Invalid UI content edit.');
  validateSite(edit.original);
  validateSite(edit.edited);
  requireCondition(sameUiContentContext(edit.original, edit.edited) && !bytesEqual(edit.original.encoded, edit.edited.encoded), 'UI content context changed or its value is unchanged.');
  return edit;
}
function replaceContent(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  if (replacements.length === 0) return bytes.slice();
  const snapshot = rootSnapshot(bytes);
  requireCondition(snapshot.root, 'The UI root is missing.');
  const root = rewriteRoot(snapshot.root, replacements, snapshot.budget);
  const output = writeContainer(snapshot.container, concatenateBytes(snapshot.roots.map(field => field === snapshot.root ? root : field.encoded)));
  requireCondition(output.byteLength <= uiContentLimits.inputBytes, 'Merged UI content output exceeds 64 MiB.');
  return output;
}
/** Strip content before layout extraction; only previously admitted layout differences may remain. */
export function stripUiContentEdits(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array): { stripped: Uint8Array; edits: UiContentEdit[] } {
  requireCondition([baseline, control, edited].every(bytes => bytes instanceof Uint8Array && bytes.byteLength <= uiContentLimits.inputBytes), 'UI content input exceeds 64 MiB.');
  requireCondition(baseline.byteLength + control.byteLength + edited.byteLength <= uiContentLimits.combinedInputBytes, 'UI content inputs exceed their combined byte limit.');
  const originalSnapshot = rootSnapshot(control), editedSnapshot = rootSnapshot(edited);
  if ((!originalSnapshot.root && !editedSnapshot.root) || (originalSnapshot.root && editedSnapshot.root && bytesEqual(originalSnapshot.root.encoded, editedSnapshot.root.encoded))) {
    return { stripped: edited.slice(), edits: [] };
  }
  const baselineSnapshot = rootSnapshot(baseline);
  requireCondition(originalSnapshot.root && editedSnapshot.root && baselineSnapshot.root
    && bytesEqual(originalSnapshot.root.encoded, baselineSnapshot.root.encoded), 'UI content requires the entire untouched-control UI to match the shared baseline.');
  const before = inspectSnapshot(control, originalSnapshot), after = inspectSnapshot(edited, editedSnapshot);
  requireCondition(before.contextFingerprint === after.contextFingerprint && before.sites.length === after.sites.length
    && before.sites.every((site, ordinal) => sameUiContentContext(site, after.sites[ordinal]!)), 'Unsupported UI identity, hierarchy, binding, style, text profile or opaque content change.');
  const edits = before.sites.flatMap((original, ordinal) => {
    const next = after.sites[ordinal]!;
    return bytesEqual(original.encoded, next.encoded) ? [] : [{ original, edited: next }];
  });
  requireCondition(edits.length <= uiContentLimits.edits, 'Too many UI content edits.');
  const stripped = replaceContent(edited, edits.map(edit => ({ path: edit.edited.path, encoded: edit.original.encoded })));
  const strippedLayout = normalizeUiPropertyRoot(stripped);
  requireCondition(strippedLayout && before.normalizedLayoutRoot && bytesEqual(strippedLayout, before.normalizedLayoutRoot), 'UI content stripping left unsupported changes or altered field framing.');
  requireCondition(bytesEqual(replaceContent(stripped, edits.map(edit => edit.edited)), edited), 'UI content changes did not reconstruct the original edited file exactly.');
  return { stripped, edits };
}
/** Apply reviewed content after layout choices and prove full-file reconstruction in reverse. */
export function applyUiContentEdits(bytes: Uint8Array, provided: readonly UiContentEdit[]): Uint8Array {
  if (provided.length === 0) return bytes.slice();
  requireCondition(provided.length <= uiContentLimits.edits, 'Too many combined UI content edits.');
  const edits = provided.map(validateUiContentEdit);
  requireCondition(new Set(edits.map(edit => edit.original.identity)).size === edits.length, 'Duplicate UI content edit.');
  const before = new Map(inspectUiContent(bytes).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = before.get(edit.original.identity);
    requireCondition(actual && sameUiContentEncoding(actual, edit.original), 'The resolved merge changed UI content or its preserved context.');
  }
  const output = replaceContent(bytes, edits.map(edit => edit.edited));
  const after = new Map(inspectUiContent(output).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = after.get(edit.edited.identity);
    requireCondition(actual && sameUiContentEncoding(actual, edit.edited), 'UI output failed exact content verification.');
  }
  requireCondition(bytesEqual(replaceContent(output, edits.map(edit => edit.original)), bytes), 'UI content output changed unrelated bytes.');
  return output;
}
