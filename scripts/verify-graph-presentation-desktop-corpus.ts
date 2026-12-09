import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyGraphPresentationEdits, reverseGraphPresentationEdits, stripGraphPresentationEdits } from '../src/core/graph-presentation-edits.ts';
import { applyGameplayValueEdits, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, parseWireMessage, readFloat32Value, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';

const [directory, ...additionalArguments] = process.argv.slice(2);
assert.ok(directory && additionalArguments.length === 0,
  'Usage: node scripts/verify-graph-presentation-desktop-corpus.ts <directory-containing-the-Conquest-files>');

interface Fingerprint { bytes: number; sha256: string }
const originalReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/native-independent-controls-2026-12-05.json', import.meta.url), 'utf8')) as {
  baseline: Fingerprint; local: { control: Fingerprint; edited: Fingerprint };
  incoming: { control: Fingerprint; edited: Fingerprint }; candidate: Fingerprint;
};
const correctedReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/gameplay-native-scalar-candidate-2026-12-06.json', import.meta.url), 'utf8')) as {
  correction: { correctedCandidate: Fingerprint; nativeReturn: Fingerprint };
};
const fingerprints = {
  Conquest_Baseline: originalReceipt.baseline,
  Control_A: originalReceipt.local.control, Edited_A: originalReceipt.local.edited,
  Control_B: originalReceipt.incoming.control, Edited_B: originalReceipt.incoming.edited,
  Conquest_Control_Assisted_Merged: originalReceipt.candidate,
  Conquest_Gameplay_Scalar_Corrected: correctedReceipt.correction.correctedCandidate,
  'Conquest_Gameplay_Scalar_Corrected Re-Export': correctedReceipt.correction.nativeReturn,
};
type OriginalName = keyof typeof fingerprints;
const originalNames = Object.keys(fingerprints) as OriginalName[];
const fingerprint = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function load(name: OriginalName): Uint8Array {
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(readFileSync(join(directory!, name + '.gil'))); }
  catch { throw new Error('A required original Conquest input could not be read.'); }
  assert.equal(bytes.length, fingerprints[name].bytes, 'An original Conquest input has an unexpected byte length.');
  assert.equal(fingerprint(bytes), fingerprints[name].sha256, 'An original Conquest input has an unexpected fingerprint.');
  return bytes;
}
function exact(actual: Uint8Array, expected: Uint8Array, label: string): void {
  assert.equal(fingerprint(actual), fingerprint(expected), label + ': fingerprint differs.');
  assert.ok(bytesEqual(actual, expected), label + ': bytes differ.');
}

function constructPresentationChanges(bytes: Uint8Array): Uint8Array {
  const container = readContainer(bytes);
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(root => {
    if (root.fieldNumber !== 10) return root.encoded;
    return replaceLengthDelimitedPayload(root, concatenateBytes(parseWireMessage(root.value).map(wrapper => {
      if (wrapper.fieldNumber !== 1) return wrapper.encoded;
      return replaceLengthDelimitedPayload(wrapper, concatenateBytes(parseWireMessage(wrapper.value).map(graph => {
        if (graph.fieldNumber !== 1) return graph.encoded;
        return replaceLengthDelimitedPayload(graph, concatenateBytes(parseWireMessage(graph.value).map(node => {
          if (node.fieldNumber !== 3) return node.encoded;
          const fields = parseWireMessage(node.value), originalCoordinate = fields.find(field => field.fieldNumber === 5);
          const previous = originalCoordinate ? readFloat32Value(originalCoordinate) : 0;
          let next = Math.fround(previous + 1);
          if (!Number.isFinite(next) || Object.is(previous, next)) next = previous === 0 ? 1 : 0;
          const rewritten = fields.filter(field => field.fieldNumber !== 5).map(field => {
            if (field.fieldNumber !== 7) return { number: field.fieldNumber, encoded: field.encoded };
            const parts = parseWireMessage(field.value), text = parts.find(part => part.fieldNumber === 1);
            const changedText = text ? concatenateBytes([text.value, new Uint8Array([46])]) : new Uint8Array([46]);
            const annotation = [...parts.filter(part => part.fieldNumber !== 1).map(part => ({ number: part.fieldNumber, encoded: part.encoded })),
              { number: 1, encoded: encodeBytesField(1, changedText) }].sort((first, second) => first.number - second.number);
            return { number: 7, encoded: replaceLengthDelimitedPayload(field, concatenateBytes(annotation.map(part => part.encoded))) };
          });
          rewritten.push({ number: 5, encoded: encodeFloat32Field(5, next) });
          rewritten.sort((first, second) => first.number - second.number);
          return replaceLengthDelimitedPayload(node, concatenateBytes(rewritten.map(field => field.encoded)));
        })));
      })));
    })));
  })));
}

const started = performance.now();
const originals = new Map(originalNames.map(name => [name, load(name)]));
try {
  const baseline = originals.get('Conquest_Baseline')!, control = originals.get('Control_A')!;
  const ordinary = originals.get('Conquest_Control_Assisted_Merged')!, corrected = originals.get('Conquest_Gameplay_Scalar_Corrected')!;
  const edited = constructPresentationChanges(control);
  const extracted = stripGraphPresentationEdits(baseline, control, edited);
  exact(extracted.stripped, control, 'Original control reconstruction');
  exact(applyGraphPresentationEdits(baseline, extracted.edits), constructPresentationChanges(baseline), 'Independent presentation construction');
  exact(reverseGraphPresentationEdits(edited, extracted.edits), control, 'Original presentation reversal');

  const graphCount = new Set(extracted.edits.map(edit => edit.graphIdentity)).size;
  const positionCount = extracted.edits.filter(edit => edit.property === 'position').length;
  const annotationCount = extracted.edits.filter(edit => edit.property === 'annotation').length;
  assert.equal(graphCount, 167);
  assert.equal(positionCount, 3_568);
  assert.equal(annotationCount, 226);
  const gameplay = stripGameplayValueEdits(baseline, baseline, corrected);
  assert.equal(gameplay.edits.length, 3);
  exact(gameplay.stripped, ordinary, 'Previously accepted gameplay reconstruction');
  const combined = applyGameplayValueEdits(applyGraphPresentationEdits(ordinary, extracted.edits), gameplay.edits);
  exact(combined, constructPresentationChanges(corrected), 'Combined accepted gameplay and presentation');
  assert.equal(combined.length, 21_833_838);
  assert.equal(fingerprint(combined), 'b731ce8a85c3ca2658bb451a7f24f677e55cde3effa87855a511594dfa120f6d');

  for (const name of originalNames) exact(load(name), originals.get(name)!, 'Original input preservation');
  console.log(JSON.stringify({ status: 'passed', graphs: graphCount, nodePositions: positionCount,
    attachedAnnotations: annotationCount, existingGameplayEdits: gameplay.edits.length,
    originalControlRestored: true, independentExpectedExact: true,
    combinedByteLength: combined.length, combinedSha256: fingerprint(combined),
    originalFilesVerifiedBefore: originalNames.length, originalFilesVerifiedAfter: originalNames.length,
    elapsedSeconds: (performance.now() - started) / 1000,
    nativeEditorValidation: 'not-run-constructed-in-memory-only' }, null, 2));
} catch (error) {
  for (const name of originalNames) exact(load(name), originals.get(name)!, 'Original input preservation after failure');
  throw error;
}
