import { readFileSync, writeFileSync } from 'node:fs';
import { projectNativeControlEdits } from '../src/core/native-control-projection.ts';
import { planProjectMerge, resolveProjectMerge } from '../src/core/project-merge.ts';

const [confirmation, baselinePath, localControlPath, localEditedPath, incomingControlPath, incomingEditedPath, outputPath, ...extra] = process.argv.slice(2);
if (confirmation !== '--confirm-untouched-controls' || !baselinePath || !localControlPath || !localEditedPath
  || !incomingControlPath || !incomingEditedPath || !outputPath || extra.length) {
  throw new Error('Usage: node scripts/merge-native-controlled.ts --confirm-untouched-controls <baseline.gil> <local-control.gil> <local-edited.gil> <incoming-control.gil> <incoming-edited.gil> <new-output.gil>');
}

const baseline = new Uint8Array(readFileSync(baselinePath));
const local = projectNativeControlEdits(baseline, new Uint8Array(readFileSync(localControlPath)),
  new Uint8Array(readFileSync(localEditedPath)), true);
const incoming = projectNativeControlEdits(baseline, new Uint8Array(readFileSync(incomingControlPath)),
  new Uint8Array(readFileSync(incomingEditedPath)), true);
const plan = planProjectMerge(baseline, local.bytes, incoming.bytes);
if (plan.status !== 'ready' || plan.blockers.length || plan.conflicts.length) {
  console.error(JSON.stringify({ status: plan.status, blockers: plan.blockers, conflicts: plan.conflicts }, null, 2));
  throw new Error('The controlled merge requires manual review. No output was written.');
}
const merged = resolveProjectMerge(plan, {});
writeFileSync(outputPath, merged, { flag: 'wx' });
console.log(JSON.stringify({
  status: 'experimental-output-written',
  local: { descriptorChanges: local.descriptorChanges, registryRecords: local.replacedRegistryRecords,
    transformChanges: local.transformChanges, scriptChanges: local.scriptChanges.length },
  incoming: { descriptorChanges: incoming.descriptorChanges, registryRecords: incoming.replacedRegistryRecords,
    transformChanges: incoming.transformChanges, scriptChanges: incoming.scriptChanges.length },
  referenceClosureVerified: false,
  nativeValidationRequired: true,
  outputPath,
}, null, 2));
