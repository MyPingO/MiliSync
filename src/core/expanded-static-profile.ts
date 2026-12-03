import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { concatenateBytes } from './vendor/binary/wire.ts';

export interface StaticComponentRecord {
  key: string;
  encoded: Uint8Array;
}

const expandedLayout = Object.freeze([
  '1', '2', '5:1', '5:13', '5:14', '5:38', '5:40', '5:111', '5:61', '5:62', '5:19', '5:52',
  '6:1', '6:2', '6:3', '6:4', '6:5', '6:6', '6:7', '6:8', '6:11', '6:12', '6:16', '6:17', '6:19', '6:20', '6:22', '8',
]);

// SHA-256 of decimal built-in model identity, NUL, and the 23 complete ordered
// additional component fields from the retained expanded native return.
// No user entity identities, names, transforms or component bodies are stored.
const observedProfiles: ReadonlySet<string> = new Set([
  '037524993c9259f77c9c34e1736299dc66e3e679751b29411b4ccf65e4a1054a',
  '20993cc8435016d7a80bdd77c6ab3893a75696ca06fd648252aa00f7abf020ac',
  '2641a5fc29376fa86e12da1389043b3fedf9f2b774d105f5bf08df13430ccd31',
  '513ae2bac17fc2b19b3ae6e2f29c229603085d714ce4e1496c9681d9630b5ece',
  '55f87b2542a076e5b7e33cd71d61dd6fed1a16139c7b281984a77f02e90d510a',
  '5ddc07d48cb9418edd5ca8315ffb18b9767e09b34c9ea5360534e37007d735ac',
  '622dcef07ddac1fb31da683c05b281106b0d86f691b242b9c163ca184593daa1',
  '859db06252f8d469db8cb2bd7ade434366a8fd8dd9075ecf7b7252ed260b5bc0',
  'ad147378bf522a2f9a406684f99425dbb33b702ebb3dfad00922831996bf9a9d',
  'b73c605a63a8a4527725e2cb89e77ac0c7156566ce4559e885ea7764b8adc7ae',
  'cb96483a49cbac1c67b80892d705e5b6049cb18fcf8d1d0e13460346049fa1d3',
  'ff897ef2ea267b82732ea66a879ff59bdb5ae37adb02db28e60b9e0b5f26a001',
]);
const primaryKeys: ReadonlySet<string> = new Set(['1', '2', '5:1', '6:1', '8']);

/** Exact observed profile, not a component-default generator or dependency-closure proof. */
export function observedExpandedStaticProfile(assetId: string, records: readonly StaticComponentRecord[]): string | null {
  if (!/^[1-9][0-9]{0,9}$/.test(assetId) || BigInt(assetId) >= 0x40000000n) return null;
  if (records.length !== expandedLayout.length
    || records.some((record, ordinal) => record.key !== expandedLayout[ordinal] || !(record.encoded instanceof Uint8Array))) return null;
  const extra = records.filter(record => !primaryKeys.has(record.key)).map(record => record.encoded);
  if (extra.reduce((total, bytes) => total + bytes.length, 0) > 16 * 1024) return null;
  const fingerprint = sha256Fingerprint(concatenateBytes([new TextEncoder().encode(assetId + '\0'), ...extra]));
  return observedProfiles.has(fingerprint) ? fingerprint : null;
}
