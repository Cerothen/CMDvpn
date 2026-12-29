import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The gateway has no npm. The finished files go to app/ui and are kept in the repository.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../app/ui', emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  // For work on the pages: "node test/demo.js" in the main folder, then "npm run dev" here.
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'https://127.0.0.1:8123', secure: false }, '/oidc': { target: 'https://127.0.0.1:8123', secure: false } } },
  test: { environment: 'jsdom', setupFiles: './src/test.setup.ts' },
});
