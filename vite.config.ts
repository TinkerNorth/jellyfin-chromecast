import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Collapse inter-tag HTML indentation whitespace in built pages while preserving pre/code/style/script blocks.
 * @returns Vite plugin applied during production builds.
 */
function minifyBuiltHtml(): Plugin {
    return {
        apply: 'build',
        name: 'minify-built-html',
        transformIndexHtml: {
            handler(html: string): string {
                const preserved: string[] = [];
                const tokenized = html.replace(
                    /<(pre|code|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,
                    (match: string): string => {
                        const index = preserved.push(match) - 1;

                        return `__HTML_PRESERVE_${index}__`;
                    }
                );
                const collapsed = tokenized
                    .replace(/<!--[\s\S]*?-->/g, '')
                    .replace(/>\s+</g, '><')
                    .replace(/\s{2,}/g, ' ')
                    .trim();

                return collapsed.replace(
                    /__HTML_PRESERVE_(\d+)__/g,
                    (_match: string, rawIndex: string): string =>
                        preserved[Number(rawIndex)] ?? ''
                );
            },
            order: 'post'
        }
    };
}

export default defineConfig({
    base: './',
    build: {
        assetsInlineLimit: 1024,
        cssTarget: 'chrome90',
        emptyOutDir: true,
        modulePreload: { polyfill: false },
        outDir: '../dist',
        rolldownOptions: {
            input: {
                index: resolve(import.meta.dirname, 'src/index.html'),
                settings: resolve(import.meta.dirname, 'src/settings.html')
            }
        },
        target: 'chrome90'
    },
    cacheDir: '../node_modules/.vite',
    plugins: [minifyBuiltHtml()],
    root: 'src',
    server: {
        port: 9000
    }
});
