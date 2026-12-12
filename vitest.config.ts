import { defineConfig } from 'vitest/config';

export default defineConfig({
    root: 'src',
    test: {
        coverage: {
            exclude: [
                '**/__tests__/**',
                'cast/cafRuntime.ts',
                'cast/types.ts',
                'jellyfin/types.ts',
                'main.ts',
                'test/**'
            ],
            include: ['**/*.ts'],
            provider: 'v8',
            reporter: ['text', 'lcov', 'json-summary'],
            reportsDirectory: '../coverage',
            thresholds: {
                branches: 82,
                functions: 90,
                lines: 90,
                statements: 90
            }
        }
    }
});
