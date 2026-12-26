import { defineConfig } from '@playwright/test';

// Its own port, so these can run at the same time as the integration tests.
process.env.SPOOL_TEST_PORT ??= '18432';

export default defineConfig({ testDir: 'tests/e2e', globalSetup: './tests/integration/media.ts', fullyParallel: true, workers: 4, timeout: 55_000, expect: { timeout: 30_000 }, reporter: 'list', outputDir: 'test-results' });
