import { defineConfig } from 'vitest/config';

export default defineConfig({
    cacheDir: '../node_modules/.vite',
    root: 'src',
    test: {
        coverage: {
            exclude: [
                '**/__tests__/**',
                'cast/types.ts',
                'domain/capabilities.ts',
                'domain/jellyfinTypes.ts',
                'domain/stateTypes.ts',
                'jellyfin/types.ts',
                'main.ts',
                'settings.ts',
                'test/**',
                'ui/renderer/types.ts',
                'ui/settings/types.ts'
            ],
            include: ['**/*.ts'],
            provider: 'v8',
            reporter: ['text', 'lcov', 'json-summary'],
            reportsDirectory: '../coverage',
            thresholds: {
                branches: 100,
                functions: 100,
                lines: 100,
                statements: 100
            }
        }
    }
});
