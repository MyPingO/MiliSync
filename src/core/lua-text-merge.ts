import { bytesEqual } from './vendor/binary/wire.ts';

export const luaTextMergeLimits = Object.freeze({
  sourceBytes: 512 * 1024,
  sourceLines: 32_768,
  changes: 2_048,
  inspectedLines: 500_000,
  inspectedCharacters: 32 * 1024 * 1024,
});

export interface LuaTextMerge {
  text: string;
  bytes: Uint8Array;
  localChangeCount: number;
  incomingChangeCount: number;
}

interface SourceChange { start: number; end: number; lines: string[] }
interface SourceRange { originalStart: number; originalEnd: number; changedStart: number; changedEnd: number }
interface SourceAnchor { original: number; changed: number }
interface ComparisonBudget { lines: number; characters: number }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

function exactLines(source: string): string[] | undefined {
  const lines: string[] = [];
  let start = 0;
  for (let position = 0; position < source.length; position += 1) {
    const character = source.charCodeAt(position);
    if (character !== 10 && character !== 13) continue;
    if (character === 13 && source.charCodeAt(position + 1) === 10) position += 1;
    lines.push(source.slice(start, position + 1));
    if (lines.length > luaTextMergeLimits.sourceLines) return undefined;
    start = position + 1;
  }
  if (start < source.length) lines.push(source.slice(start));
  return lines.length <= luaTextMergeLimits.sourceLines ? lines : undefined;
}

function inspectLine(line: string, budget: ComparisonBudget): boolean {
  budget.lines -= 1;
  budget.characters -= line.length;
  return budget.lines >= 0 && budget.characters >= 0;
}

function lineOccurrences(lines: readonly string[], start: number, end: number, budget: ComparisonBudget): Map<string, number> | undefined {
  const occurrences = new Map<string, number>();
  for (let position = start; position < end; position += 1) {
    const line = lines[position]!;
    if (!inspectLine(line, budget)) return undefined;
    occurrences.set(line, occurrences.has(line) ? -1 : position);
  }
  return occurrences;
}

function ambiguousBoundary(original: readonly string[], change: SourceChange): boolean {
  const before = change.start > 0 ? original[change.start - 1] : undefined;
  const after = change.end < original.length ? original[change.end] : undefined;
  const changedLines = new Set([...original.slice(change.start, change.end), ...change.lines]);
  return (before !== undefined && changedLines.has(before)) || (after !== undefined && changedLines.has(after));
}

function repeatedLinesStayWithinAnchors(original: readonly string[], changed: readonly string[], range: SourceRange,
  anchors: readonly SourceAnchor[], repeated: ReadonlySet<string>, budget: ComparisonBudget): boolean {
  let originalStart = range.originalStart;
  let changedStart = range.changedStart;
  for (const anchor of [...anchors, { original: range.originalEnd, changed: range.changedEnd }]) {
    const balances = new Map<string, number>();
    for (let position = originalStart; position < anchor.original; position += 1) {
      const line = original[position]!;
      if (!inspectLine(line, budget)) return false;
      if (repeated.has(line)) balances.set(line, (balances.get(line) ?? 0) + 1);
    }
    for (let position = changedStart; position < anchor.changed; position += 1) {
      const line = changed[position]!;
      if (!inspectLine(line, budget)) return false;
      if (repeated.has(line)) balances.set(line, (balances.get(line) ?? 0) - 1);
    }
    if ([...balances.values()].some(balance => balance !== 0)) return false;
    originalStart = anchor.original + 1;
    changedStart = anchor.changed + 1;
  }
  return true;
}

function sourceChanges(original: readonly string[], changed: readonly string[], budget: ComparisonBudget): SourceChange[] | undefined {
  const pending: SourceRange[] = [{ originalStart: 0, originalEnd: original.length, changedStart: 0, changedEnd: changed.length }];
  const changes: SourceChange[] = [];
  while (pending.length) {
    let { originalStart, originalEnd, changedStart, changedEnd } = pending.pop()!;
    while (originalStart < originalEnd && changedStart < changedEnd) {
      if (!inspectLine(original[originalStart]!, budget) || !inspectLine(changed[changedStart]!, budget)) return undefined;
      if (original[originalStart] !== changed[changedStart]) break;
      originalStart += 1;
      changedStart += 1;
    }
    while (originalStart < originalEnd && changedStart < changedEnd) {
      if (!inspectLine(original[originalEnd - 1]!, budget) || !inspectLine(changed[changedEnd - 1]!, budget)) return undefined;
      if (original[originalEnd - 1] !== changed[changedEnd - 1]) break;
      originalEnd -= 1;
      changedEnd -= 1;
    }
    if (originalStart === originalEnd && changedStart === changedEnd) continue;
    if (originalStart === originalEnd || changedStart === changedEnd) {
      changes.push({ start: originalStart, end: originalEnd, lines: changed.slice(changedStart, changedEnd) });
    } else {
      const originalOccurrences = lineOccurrences(original, originalStart, originalEnd, budget);
      const changedOccurrences = lineOccurrences(changed, changedStart, changedEnd, budget);
      if (!originalOccurrences || !changedOccurrences) return undefined;
      const anchors: SourceAnchor[] = [];
      const repeated = new Set<string>();
      let sharedLines = false;
      for (const [line, originalPosition] of originalOccurrences) {
        const changedPosition = changedOccurrences.get(line);
        if (changedPosition === undefined) continue;
        sharedLines = true;
        if (originalPosition >= 0 && changedPosition >= 0) anchors.push({ original: originalPosition, changed: changedPosition });
        else repeated.add(line);
      }
      if (!anchors.length) {
        if (sharedLines) return undefined;
        changes.push({ start: originalStart, end: originalEnd, lines: changed.slice(changedStart, changedEnd) });
      } else {
        let priorChanged = changedStart - 1;
        for (const anchor of anchors) {
          if (anchor.changed <= priorChanged) return undefined;
          priorChanged = anchor.changed;
        }
        if (repeated.size && !repeatedLinesStayWithinAnchors(original, changed,
          { originalStart, originalEnd, changedStart, changedEnd }, anchors, repeated, budget)) return undefined;
        for (const anchor of anchors) {
          pending.push({ originalStart, originalEnd: anchor.original, changedStart, changedEnd: anchor.changed });
          originalStart = anchor.original + 1;
          changedStart = anchor.changed + 1;
        }
        pending.push({ originalStart, originalEnd, changedStart, changedEnd });
      }
    }
    if (changes.length > luaTextMergeLimits.changes || pending.length > luaTextMergeLimits.sourceLines) return undefined;
  }
  changes.sort((first, second) => first.start - second.start || first.end - second.end);
  if (changes.some(change => ambiguousBoundary(original, change))) return undefined;
  const detailed = changes.flatMap(change => change.end - change.start === change.lines.length && change.lines.length > 1
    ? change.lines.map((line, ordinal) => ({ start: change.start + ordinal, end: change.start + ordinal + 1, lines: [line] })) : [change]);
  return detailed.length <= luaTextMergeLimits.changes ? detailed : undefined;
}

function applyChanges(original: readonly string[], changes: readonly SourceChange[]): string {
  const parts: string[] = [];
  let position = 0;
  for (const change of changes) {
    while (position < change.start) { parts.push(original[position]!); position += 1; }
    for (const line of change.lines) parts.push(line);
    position = change.end;
  }
  while (position < original.length) { parts.push(original[position]!); position += 1; }
  return parts.join('');
}

function identicalChange(first: SourceChange, second: SourceChange): boolean {
  return first.start === second.start && first.end === second.end && first.lines.length === second.lines.length
    && first.lines.every((line, position) => line === second.lines[position]);
}

function changesOverlap(first: SourceChange, second: SourceChange): boolean {
  if (first.start === first.end) return first.start >= second.start && first.start <= second.end;
  if (second.start === second.end) return second.start >= first.start && second.start <= first.end;
  return first.start < second.end && second.start < first.end;
}

/** Combine exact line edits only when both contributor mappings and their union are unambiguous. */
export function mergeLuaText(base: Uint8Array, local: Uint8Array, incoming: Uint8Array): LuaTextMerge | undefined {
  if ([base, local, incoming].some(source => source.length > luaTextMergeLimits.sourceBytes)) return undefined;
  if (bytesEqual(base, local) || bytesEqual(base, incoming) || bytesEqual(local, incoming)) return undefined;
  let sources: string[];
  try { sources = [base, local, incoming].map(source => decoder.decode(source)); }
  catch { return undefined; }
  const lines = sources.map(exactLines);
  if (lines.some(source => source === undefined)) return undefined;
  const [originalLines, localLines, incomingLines] = lines as [string[], string[], string[]];
  const budget: ComparisonBudget = { lines: luaTextMergeLimits.inspectedLines, characters: luaTextMergeLimits.inspectedCharacters };
  const localChanges = sourceChanges(originalLines, localLines, budget);
  const incomingChanges = sourceChanges(originalLines, incomingLines, budget);
  if (!localChanges?.length || !incomingChanges?.length) return undefined;
  if (applyChanges(originalLines, localChanges) !== sources[1] || applyChanges(originalLines, incomingChanges) !== sources[2]) return undefined;
  const mergedChanges = [...localChanges];
  for (const incomingChange of incomingChanges) {
    let duplicate = false;
    for (const localChange of localChanges) {
      if (identicalChange(localChange, incomingChange)) { duplicate = true; continue; }
      if (changesOverlap(localChange, incomingChange)) return undefined;
    }
    if (!duplicate) mergedChanges.push(incomingChange);
  }
  if (mergedChanges.length > luaTextMergeLimits.changes) return undefined;
  const outputLines = originalLines.length + mergedChanges.reduce((total, change) => total + change.lines.length - (change.end - change.start), 0);
  if (outputLines > luaTextMergeLimits.sourceLines) return undefined;
  mergedChanges.sort((first, second) => first.start - second.start || first.end - second.end);
  const text = applyChanges(originalLines, mergedChanges);
  const bytes = encoder.encode(text);
  if (bytes.length > luaTextMergeLimits.sourceBytes || bytesEqual(bytes, base)) return undefined;
  return { text, bytes, localChangeCount: localChanges.length, incomingChangeCount: incomingChanges.length };
}
