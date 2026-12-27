import { defineConfig } from 'vitest/config';

export default defineConfig({
    cacheDir: 'node_modules/.vite-jellyfin',
    test: {
        hookTimeout: 180_000,
        include: ['scripts/jellyfin/*.test.ts'],
        testTimeout: 120_000
    }
});
