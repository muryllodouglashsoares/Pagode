import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Mesmo banco de testes da API, recriado a partir das migrações.
    globalSetup: ['../api/test/global-setup.ts'],
    setupFiles: ['../api/test/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
