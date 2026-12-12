import { defineConfig } from 'vite';

export default defineConfig({
    base: './',
    build: {
        assetsInlineLimit: 0,
        emptyOutDir: true,
        outDir: '../dist',
        target: 'es2022'
    },
    root: 'src',
    server: {
        port: 9000
    }
});
