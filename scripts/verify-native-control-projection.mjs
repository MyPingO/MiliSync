import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectNativeControlEdits } from '../src/core/native-control-projection.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';

const paths = process.argv.slice(2);
assert.equal(paths.length, 6, 'Usage: node scripts/verify-native-control-projection.mjs <baseline> <same-project-control> <scene-test> <game-test> <merged-candidate> <native-reexport>');
const [baseline, control, scene, game, candidate, native] = paths.map(path => new Uint8Array(readFileSync(path)));

function roots(bytes) {
  return parseWireMessage(readContainer(bytes).payload);
}

function rewriteRoot(bytes, number, rewrite) {
  const container = readContainer(bytes);
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(field =>
    field.fieldNumber === number ? rewrite(field) : field.encoded)));
}

function rewritePath(bytes, path, rewrite) {
  return rewriteRoot(bytes, path[0][0], root => {
    function descend(field, remaining) {
      if (!remaining.length) return rewrite(field);
      const [number, ordinal] = remaining[0];
      let occurrence = 0;
      let found = false;
      const rewritten = concatenateBytes(parseWireMessage(field.value).map(child => {
        if (child.fieldNumber !== number || occurrence++ !== ordinal) return child.encoded;
        found = true;
        return descend(child, remaining.slice(1));
      }));
      assert.ok(found);
      return replaceLengthDelimitedPayload(field, rewritten);
    }
    return descend(root, path.slice(1));
  });
}

const entityRecords = parseWireMessage(roots(candidate).find(root => root.fieldNumber === 5).value).filter(field => field.fieldNumber === 1);
const originalEntities = parseWireMessage(roots(baseline).find(root => root.fieldNumber === 5).value).filter(field => field.fieldNumber === 1);
const changedEntityOrdinal = entityRecords.findIndex((field, ordinal) => !bytesEqual(field.encoded, originalEntities[ordinal].encoded));
assert.ok(changedEntityOrdinal >= 0);
const componentFields = parseWireMessage(entityRecords[changedEntityOrdinal].value).filter(field => field.fieldNumber === 6);
const transformOrdinal = componentFields.findIndex(field => {
  const marker = parseWireMessage(field.value).find(child => child.fieldNumber === 1);
  return marker && readUnsignedValue(marker) === 1n;
});
assert.ok(transformOrdinal >= 0);
const transformPath = [[5, 0], [1, changedEntityOrdinal], [6, transformOrdinal], [11, 0], [1, 0]];
const modifyTransform = bytes => rewritePath(bytes, transformPath, field => {
  const axes = parseWireMessage(field.value);
  assert.ok(axes.some(axis => axis.fieldNumber === 1));
  return replaceLengthDelimitedPayload(field, concatenateBytes(axes.map(axis => axis.fieldNumber === 1 ? encodeFloat32Field(1, 123.5) : axis.encoded)));
});
const scripts = parseWireMessage(roots(candidate).find(root => root.fieldNumber === 50).value).filter(field => field.fieldNumber === 1);
const simple = scripts.flatMap((field, ordinal) => parseWireMessage(field.value).length === 4 ? [ordinal] : []);
function modifyScript(bytes, ordinal, comment) {
  return rewritePath(bytes, [[50, 0], [1, ordinal], [5, 0]], field =>
    replaceLengthDelimitedPayload(field, concatenateBytes([field.value, new TextEncoder().encode('\n-- ' + comment + '\n')])));
}
let passed = 0;
function check(label, action) { action(); passed++; console.log('PASS', label); }
function project(ancestor, baselineControl, edited) { return projectNativeControlEdits(ancestor, baselineControl, edited, true); }

check('native round-trip drift removed without changing the common ancestor', () => {
  const result = project(candidate, native, native);
  assert.ok(bytesEqual(result.bytes, candidate));
  assert.equal(result.descriptorChanges, 409);
  assert.equal(result.replacedRegistryRecords, 2);
  assert.equal(result.transformChanges, 0);
  assert.equal(result.referenceClosureVerified, false);
});
check('same-project control and timestamp-only save preserve exact original', () =>
  assert.ok(bytesEqual(project(baseline, control, control).bytes, baseline)));
check('native control plus position edit projects onto exact ancestor', () => {
  const result = project(candidate, native, modifyTransform(native));
  assert.equal(result.transformChanges, 1);
  assert.ok(bytesEqual(result.bytes, modifyTransform(candidate)));
});
check('native control plus independent Lua edit projects exactly', () => {
  const result = project(candidate, native, modifyScript(native, simple[0], 'validation script one'));
  assert.equal(result.scriptChanges.length, 1);
  assert.ok(bytesEqual(result.bytes, modifyScript(candidate, simple[0], 'validation script one')));
});
check('native control plus two Lua edits and position edit project exactly', () => {
  const mutate = bytes => modifyScript(modifyScript(modifyTransform(bytes), simple[0], 'validation script one'), simple[1], 'validation script two');
  const result = project(candidate, native, mutate(native));
  assert.equal(result.scriptChanges.length, 2);
  assert.equal(result.transformChanges, 1);
  assert.ok(bytesEqual(result.bytes, mutate(candidate)));
});
check('control attestation is required', () =>
  assert.throws(() => projectNativeControlEdits(candidate, native, native, false), /Confirm/));
check('older edited files cannot masquerade as untouched controls', () => {
  assert.throws(() => project(baseline, scene, scene), /descriptor changes|Unexplained differences/);
  assert.throws(() => project(baseline, game, game), /descriptor changes|Unexplained differences/);
});
check('an opaque change after control is rejected', () => {
  const edited = rewriteRoot(native, 15, field => replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encodeUnsignedField(99, 1n)])));
  assert.throws(() => project(candidate, native, edited), /Unsupported edit/);
});
check('post-control descriptor changes are not normalized', () =>
  assert.throws(() => project(candidate, native, rewriteRoot(native, 4, () => roots(candidate).find(field => field.fieldNumber === 4).encoded)), /Unsupported edit/));
check('inconsistent registry changes are rejected', () => {
  const broken = rewriteRoot(native, 31, () => roots(candidate).find(field => field.fieldNumber === 31).encoded);
  assert.throws(() => project(candidate, broken, broken), /corroborated/);
});
check('a modified existing registry record is not accepted', () => {
  const broken = rewritePath(native, [[31, 0], [3, 0], [1, 0]], field => encodeUnsignedField(1, readUnsignedValue(field) + 1n));
  assert.throws(() => project(candidate, broken, broken), /reference changes|edited or reordered/);
});
check('unsupported vector payload is rejected', () => {
  const broken = rewritePath(native, transformPath, field => replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encodeUnsignedField(99, 1n)])));
  assert.throws(() => project(candidate, native, broken), /unsupported or nonfinite/);
});
check('script edits made before control are rejected', () => {
  const broken = modifyScript(native, simple[0], 'control should not contain this');
  assert.throws(() => project(candidate, broken, broken), /Unexplained differences/);
});
console.log('Passed', passed, 'native control projection checks');
