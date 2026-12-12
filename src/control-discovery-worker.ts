import { createNativeControlInspector } from './core/native-control-discovery.ts';
import type { ControlDiscoveryRequest, ControlDiscoveryReply } from './control-discovery-session.ts';

let inspectCandidate: ReturnType<typeof createNativeControlInspector> | undefined;
function reply(message: ControlDiscoveryReply): void { self.postMessage(message); }

self.addEventListener('message', (event: MessageEvent<ControlDiscoveryRequest>) => {
  try {
    const request = event.data;
    if (request.kind === 'prepare') {
      inspectCandidate = undefined;
      if (request.baseline.byteLength + request.local.byteLength + request.incoming.byteLength > 128 * 1024 * 1024) {
        throw new Error('The selected versions exceed the saved-control search size limit.');
      }
      inspectCandidate = createNativeControlInspector(request.baseline, request.local, request.incoming);
      reply({ kind: 'ready' });
    } else if (request.kind === 'check') {
      if (!inspectCandidate) throw new Error('Prepare the shared and edited versions before checking controls.');
      reply({ kind: 'checked', matches: inspectCandidate(request.candidate) });
    } else throw new Error('Unknown saved-control search request.');
  } catch (error) {
    reply({ kind: 'failed', message: error instanceof Error ? error.message : 'The saved-control search failed.' });
  }
});
