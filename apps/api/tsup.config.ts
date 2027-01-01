import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // Pacotes do monorepo são consumidos como código-fonte (DT-02): entram no bundle.
  noExternal: ['@pagode/contracts', '@pagode/net-policy'],
});
