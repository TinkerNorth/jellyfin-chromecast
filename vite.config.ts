import { defineConfig } from 'vite';

export default defineConfig({
    base: './',
    build: {
        assetsInlineLimit: 1024,
        emptyOutDir: true,
        outDir: '../dist',
        target: 'es2022'
    },
    root: 'src',
    server: {
        port: 9000
    }
});
