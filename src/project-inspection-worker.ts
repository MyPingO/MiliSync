import { inspectProjectContent } from './core/project-content.ts';

self.addEventListener('message', (event: MessageEvent<Uint8Array>) => {
  try {
    self.postMessage({ kind: 'complete', summary: inspectProjectContent(event.data) });
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : 'The project could not be inspected.' });
  }
});
