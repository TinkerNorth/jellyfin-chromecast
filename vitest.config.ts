import { defineConfig } from 'vitest/config';

export default defineConfig({
    root: 'src',
    test: {
        coverage: {
            exclude: ['**/__tests__/**', 'app.ts', 'test/**', 'types/**'],
            include: ['**/*.ts'],
            provider: 'v8',
            reporter: ['text', 'lcov', 'json-summary'],
            reportsDirectory: '../coverage',
            thresholds: {
                branches: 80,
                functions: 90,
                lines: 88,
                statements: 88
            }
        }
    }
});
