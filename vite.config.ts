import { defineConfig } from 'vitest/config';

// Static build: output in dist/ can be deployed to Cloudflare Pages as-is.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1024,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
