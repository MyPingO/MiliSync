import type { FullConfig } from '@playwright/test';
import { browserTestIdentityFromEnvironment, verifyBrowserTestServer } from './browser-test-server.ts';

export default async function verifyProductionServer(configuration: FullConfig): Promise<void> {
  const identity = browserTestIdentityFromEnvironment();
  if (configuration.projects.some(project => project.use.baseURL !== identity.url)) {
    throw new Error('Browser acceptance must use the production server owned by this run.');
  }
  await verifyBrowserTestServer(identity);
}
