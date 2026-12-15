import { defineConfig } from 'vitest/config';
import { webApp } from './scripts/lib/webapp';

export default defineConfig({
  base: './',
  plugins: [webApp()],
  build: { target: 'es2022' },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000 },
});
