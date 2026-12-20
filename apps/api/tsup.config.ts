import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // contracts é consumido como código-fonte (DT-02): entra no bundle.
  noExternal: ['@pagode/contracts'],
});
