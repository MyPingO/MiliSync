import { readContainer } from './vendor/binary/container.ts';
import { bytesEqual, parseWireMessage } from './vendor/binary/wire.ts';

const maximumFileBytes = 64 * 1024 * 1024;

function projectRoots(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > maximumFileBytes) {
    throw new Error('Native control pairing requires a nonempty GIL of at most 64 MiB.');
  }
  const container = readContainer(bytes);
  if (container.kind !== 'gil') throw new Error('Native control pairing requires GIL project exports.');
  return parseWireMessage(container.payload);
}

/** Reject mismatched project metadata before expensive comparison; matching metadata alone does not verify an untouched control. */
export function assertNativeControlPair(controlBytes: Uint8Array, editedBytes: Uint8Array): void {
  const controlRoots = projectRoots(controlBytes);
  const editedRoots = projectRoots(editedBytes);
  for (const fieldNumber of [1, 2]) {
    const controlFields = controlRoots.filter(field => field.fieldNumber === fieldNumber);
    const editedFields = editedRoots.filter(field => field.fieldNumber === fieldNumber);
    if (controlFields.length > 1 || editedFields.length > 1) {
      throw new Error('The saved project identity or title is ambiguous. Choose unmodified native GIL exports.');
    }
    if (controlFields.length !== editedFields.length || (controlFields.length === 1
      && !bytesEqual(controlFields[0]!.encoded, editedFields[0]!.encoded))) {
      throw new Error('Unsupported edit after control export: the saved project ID or title differs. Choose the untouched export from the same imported project as the edited GIL.');
    }
  }
}
