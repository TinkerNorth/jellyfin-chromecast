import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, test } from 'vitest';
import {
    parseLegacyMessage,
    translateLegacyMessage,
    translateTinkerNorthMessage
} from '../cast/connectSdkAdapter';

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..'
);

const SUPPORTED_LOCALES = ['de', 'en', 'es', 'fr'] as const;

const PURE_TYPE_ONLY_FILES = [
    'src/domain/capabilities.ts',
    'src/domain/jellyfinTypes.ts',
    'src/domain/stateTypes.ts',
    'src/cast/types.ts',
    'src/jellyfin/types.ts',
    'src/ui/renderer/types.ts',
    'src/ui/settings/types.ts'
] as const;

const DOC_FILES_WITHOUT_GITHUB_PAGES = [
    'README.md',
    'SECURITY.md',
    'CONTRIBUTING.md'
] as const;

const FORBIDDEN_DOC_PATTERNS: readonly Readonly<{
    label: string;
    pattern: RegExp;
}>[] = [
    { label: 'GitHub Pages', pattern: /\bgithub\s+pages\b/i },
    { label: 'CNAME', pattern: /\bCNAME\b/ },
    { label: 'Rollback Pages', pattern: /\brollback\s+pages\b/i }
];

const KEYFRAME_LAYOUT_PROPS = new Set([
    'bottom',
    'height',
    'left',
    'right',
    'top',
    'width'
]);

interface CssBlock {
    readonly body: string;
    readonly header: string;
}

/**
 * Recursively collect files matching a predicate under a directory, sorted lexicographically.
 * @param rootDir - Directory path to walk.
 * @param predicate - Filter returning true for included file paths.
 * @param skipDir - Optional directory filter returning true to prune traversal.
 * @returns Sorted list of matching absolute file paths.
 */
function collectFiles(
    rootDir: string,
    predicate: (filePath: string) => boolean,
    skipDir?: (dirPath: string, name: string) => boolean
): string[] {
    const results: string[] = [];

    if (!fs.existsSync(rootDir)) {
        return results;
    }

    const entries = fs.readdirSync(rootDir, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = path.join(rootDir, entry.name);

        if (entry.isDirectory()) {
            if (skipDir?.(fullPath, entry.name) === true) {
                continue;
            }

            results.push(...collectFiles(fullPath, predicate, skipDir));
        } else if (entry.isFile() && predicate(fullPath)) {
            results.push(fullPath);
        }
    }

    return results.sort();
}

/**
 * Compute a 1-indexed line number in a TypeScript SourceFile for a given node.
 * @param sourceFile - Parsed TypeScript SourceFile.
 * @param node - AST node to locate.
 * @returns 1-indexed source line number.
 */
function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
    return (
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
            .line + 1
    );
}

/**
 * Inspect TypeScript source text via the compiler AST for forbidden code shapes:
 * anonymous ClassExpression, nested ClassDeclaration inside functions/methods, and standalone anonymous FunctionExpression.
 * @param fileName - Display file path for diagnostic messages.
 * @param sourceText - TypeScript source content.
 * @returns List of human-readable violation strings (empty when compliant).
 */
function findCodeShapeViolations(
    fileName: string,
    sourceText: string
): string[] {
    const sourceFile = ts.createSourceFile(
        fileName,
        sourceText,
        ts.ScriptTarget.Latest,
        true
    );
    const violations: string[] = [];

    /**
     * Traverse AST nodes tracking whether execution is inside a function-like scope.
     * @param node - Current AST node.
     * @param insideFunction - True when an ancestor is a function, method, arrow, or constructor.
     */
    function visit(node: ts.Node, insideFunction: boolean): void {
        if (ts.isClassExpression(node)) {
            violations.push(
                `${fileName}:${getLineNumber(sourceFile, node)}: anonymous ClassExpression`
            );
        }

        if (ts.isClassDeclaration(node) && insideFunction) {
            violations.push(
                `${fileName}:${getLineNumber(sourceFile, node)}: nested ClassDeclaration inside function/method`
            );
        }

        if (ts.isFunctionExpression(node) && node.name === undefined) {
            violations.push(
                `${fileName}:${getLineNumber(sourceFile, node)}: standalone anonymous FunctionExpression`
            );
        }

        const nextInsideFunction = insideFunction || ts.isFunctionLike(node);

        ts.forEachChild(node, (child) => {
            visit(child, nextInsideFunction);
        });
    }

    visit(sourceFile, false);

    return violations;
}

const RAW_CLASS_DEF_PATTERN =
    /\bclass\s+[A-Za-z_$][\w$]*(?:\s+extends\s+[A-Za-z_$][\w$.]*)?\s*\{/;

/**
 * Inspect TypeScript source text via the compiler AST for raw-string JavaScript `class` definitions embedded inside template literals.
 * @param fileName - Display file path for diagnostic messages.
 * @param sourceText - TypeScript source content.
 * @returns List of human-readable violation strings (empty when compliant).
 */
function findTemplateLiteralClassDefinitions(
    fileName: string,
    sourceText: string
): string[] {
    const sourceFile = ts.createSourceFile(
        fileName,
        sourceText,
        ts.ScriptTarget.Latest,
        true
    );
    const violations: string[] = [];

    /**
     * Visit AST nodes looking for template literal chunks containing raw JS class declarations.
     * @param node - Current AST node.
     */
    function visit(node: ts.Node): void {
        if (
            (ts.isNoSubstitutionTemplateLiteral(node) ||
                ts.isTemplateHead(node) ||
                ts.isTemplateMiddle(node) ||
                ts.isTemplateTail(node)) &&
            RAW_CLASS_DEF_PATTERN.test(node.text)
        ) {
            violations.push(
                `${fileName}:${getLineNumber(sourceFile, node)}: raw-string class definition inside template literal`
            );
        }

        ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    return violations;
}

/**
 * Unwrap nested Object.freeze(...) calls around an AST expression.
 * @param expr - Initial AST expression.
 * @returns Innermost unwrapped expression.
 */
function unwrapObjectFreeze(expr: ts.Expression): ts.Expression {
    let current = expr;

    while (
        ts.isCallExpression(current) &&
        ts.isPropertyAccessExpression(current.expression) &&
        ts.isIdentifier(current.expression.expression) &&
        current.expression.expression.text === 'Object' &&
        current.expression.name.text === 'freeze' &&
        current.arguments.length === 1
    ) {
        const firstArg = current.arguments[0];

        if (firstArg === undefined) {
            break;
        }

        current = firstArg;
    }

    return current;
}

/**
 * Extract the property key string from an ObjectLiteral property name node.
 * @param name - PropertyName AST node.
 * @returns Key text, or null when computed/unsupported.
 */
function readPropertyName(name: ts.PropertyName): string | null {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
        return name.text;
    }

    return null;
}

/**
 * Parse a string-literal type union and its multi-locale message catalog from an i18n TypeScript module.
 * @param relativePath - Repository-relative path to the i18n module.
 * @param typeName - Exported union type name (e.g. 'MessageKey').
 * @param catalogConstName - Constant holding the locale -> key -> message object literal.
 * @returns Extracted union keys and per-locale message maps.
 */
function parseI18nModule(
    relativePath: string,
    typeName: string,
    catalogConstName: string
): Readonly<{
    catalog: ReadonlyMap<string, ReadonlyMap<string, string>>;
    keys: readonly string[];
}> {
    const fullPath = path.join(REPO_ROOT, relativePath);
    const sourceText = fs.readFileSync(fullPath, 'utf8');
    const sourceFile = ts.createSourceFile(
        relativePath,
        sourceText,
        ts.ScriptTarget.Latest,
        true
    );
    const keys: string[] = [];
    const catalog = new Map<string, Map<string, string>>();

    /**
     * Extract string-literal members from a union type declaration.
     * @param typeNode - TypeNode of the type alias.
     */
    function collectUnionLiterals(typeNode: ts.TypeNode): void {
        if (ts.isUnionTypeNode(typeNode)) {
            for (const member of typeNode.types) {
                collectUnionLiterals(member);
            }

            return;
        }

        if (
            ts.isLiteralTypeNode(typeNode) &&
            ts.isStringLiteral(typeNode.literal)
        ) {
            keys.push(typeNode.literal.text);
        }
    }

    /**
     * Extract locale -> key -> string message entries from a catalog object literal.
     * @param initializer - Initializer expression for the catalog variable.
     */
    function collectCatalog(initializer: ts.Expression): void {
        const rootObj = unwrapObjectFreeze(initializer);

        if (!ts.isObjectLiteralExpression(rootObj)) {
            return;
        }

        for (const localeProp of rootObj.properties) {
            if (!ts.isPropertyAssignment(localeProp)) {
                continue;
            }

            const localeName = readPropertyName(localeProp.name);

            if (localeName === null) {
                continue;
            }

            const localeObj = unwrapObjectFreeze(localeProp.initializer);

            if (!ts.isObjectLiteralExpression(localeObj)) {
                continue;
            }

            const entries = new Map<string, string>();

            for (const msgProp of localeObj.properties) {
                if (!ts.isPropertyAssignment(msgProp)) {
                    continue;
                }

                const keyName = readPropertyName(msgProp.name);

                if (
                    keyName !== null &&
                    (ts.isStringLiteral(msgProp.initializer) ||
                        ts.isNoSubstitutionTemplateLiteral(msgProp.initializer))
                ) {
                    entries.set(keyName, msgProp.initializer.text);
                }
            }

            catalog.set(localeName, entries);
        }
    }

    for (const stmt of sourceFile.statements) {
        if (ts.isTypeAliasDeclaration(stmt) && stmt.name.text === typeName) {
            collectUnionLiterals(stmt.type);
        } else if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
                if (
                    ts.isIdentifier(decl.name) &&
                    decl.name.text === catalogConstName &&
                    decl.initializer !== undefined
                ) {
                    collectCatalog(decl.initializer);
                }
            }
        }
    }

    return { catalog, keys };
}

/**
 * Extract sorted `{placeholder}` token names from a localized message string.
 * @param message - Localized message template string.
 * @returns Sorted list of placeholder names (preserving duplicates if present).
 */
function extractPlaceholders(message: string): string[] {
    const tokens: string[] = [];

    for (const match of message.matchAll(/\{(\w+)\}/g)) {
        const name = match[1];

        if (name !== undefined) {
            tokens.push(name);
        }
    }

    return tokens.sort();
}

/**
 * Extract the normalized Content-Security-Policy content attribute from an HTML document.
 * @param htmlText - Raw HTML file text.
 * @returns Collapsed single-line CSP string, or null when missing.
 */
function extractMetaCsp(htmlText: string): string | null {
    const metaMatch =
        /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(
            htmlText
        );

    if (metaMatch === null) {
        return null;
    }

    const doubleQuoted = /\bcontent="([^"]+)"/i.exec(metaMatch[0]);
    const singleQuoted = /\bcontent='([^']+)'/i.exec(metaMatch[0]);
    const rawContent = doubleQuoted?.[1] ?? singleQuoted?.[1];

    if (rawContent === undefined) {
        return null;
    }

    return rawContent.replace(/\s+/g, ' ').trim();
}

/**
 * Parse Cloudflare Pages / canonical `_headers` sections into route -> header map.
 * @param headersText - Raw text of `src/public/_headers`.
 * @returns Map from route pattern (e.g. '/*', '/', '/settings') to header key -> value map.
 */
function parseHeadersSpec(
    headersText: string
): Map<string, Map<string, string>> {
    const routes = new Map<string, Map<string, string>>();
    let currentRoute: Map<string, string> | null = null;

    for (const rawLine of headersText.split(/\r?\n/)) {
        const trimmed = rawLine.trim();

        if (trimmed.length === 0 || trimmed.startsWith('#')) {
            continue;
        }

        if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
            const routeMap = new Map<string, string>();

            routes.set(trimmed, routeMap);
            currentRoute = routeMap;
            continue;
        }

        if (currentRoute === null) {
            continue;
        }

        const colonIdx = trimmed.indexOf(':');

        if (colonIdx === -1) {
            continue;
        }

        const name = trimmed.slice(0, colonIdx).trim();
        const value = trimmed.slice(colonIdx + 1).trim();

        currentRoute.set(name, value);
    }

    return routes;
}

/**
 * Remove `frame-ancestors 'none'` from an HTTP CSP directive list and normalize directive spacing.
 * @param httpCsp - Raw HTTP Content-Security-Policy value.
 * @returns Normalized CSP string suitable for direct comparison against an HTML `<meta>` CSP.
 */
function stripFrameAncestors(httpCsp: string): string {
    return httpCsp
        .split(';')
        .map((directive) => directive.trim())
        .filter(
            (directive) =>
                directive.length > 0 &&
                !directive.toLowerCase().startsWith('frame-ancestors ')
        )
        .join('; ');
}

/**
 * Strip CSS block comments while preserving line structure.
 * @param cssText - Raw CSS stylesheet text.
 * @returns Comment-free CSS string.
 */
function stripCssComments(cssText: string): string {
    return cssText.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Extract top-level or nested `@keyframes <name> { ... }` blocks from comment-free CSS.
 * @param cssText - Raw CSS stylesheet text.
 * @returns Array of extracted `@keyframes` blocks with header and inner body.
 */
function extractKeyframesBlocks(cssText: string): CssBlock[] {
    const clean = stripCssComments(cssText);
    const blocks: CssBlock[] = [];
    const headerRegex = /@keyframes\s+[^{]+\{/g;
    let match = headerRegex.exec(clean);

    while (match !== null) {
        const openBraceIndex = match.index + match[0].length - 1;
        let depth = 1;
        let cursor = openBraceIndex + 1;

        while (cursor < clean.length && depth > 0) {
            const ch = clean[cursor];

            if (ch === '{') {
                depth += 1;
            } else if (ch === '}') {
                depth -= 1;
            }

            cursor += 1;
        }

        blocks.push({
            body: clean.slice(
                openBraceIndex + 1,
                Math.max(openBraceIndex + 1, cursor - 1)
            ),
            header: match[0].slice(0, -1).trim()
        });
        headerRegex.lastIndex = cursor;
        match = headerRegex.exec(clean);
    }

    return blocks;
}

/**
 * Extract all CSS property names declared inside a `@keyframes` body.
 * @param body - Inner text of a `@keyframes` block.
 * @returns List of lowercase CSS property names declared inside its keyframe stops.
 */
function extractKeyframeProperties(body: string): string[] {
    const properties: string[] = [];
    const stopRegex = /\{([^{}]*)\}/g;
    let stopMatch = stopRegex.exec(body);

    while (stopMatch !== null) {
        const declBlock = stopMatch[1] ?? '';

        for (const declaration of declBlock.split(';')) {
            const colonIdx = declaration.indexOf(':');

            if (colonIdx === -1) {
                continue;
            }

            const prop = declaration.slice(0, colonIdx).trim().toLowerCase();

            if (prop.length > 0) {
                properties.push(prop);
            }
        }

        stopMatch = stopRegex.exec(body);
    }

    return properties;
}

/**
 * Find the selector headers of every leaf CSS rule block containing a target substring.
 * @param cssText - Raw CSS stylesheet text.
 * @param needle - Case-insensitive substring to locate inside rule declaration bodies.
 * @returns Selector headers for all rule blocks whose body contains `needle`.
 */
function findRuleSelectorsContaining(
    cssText: string,
    needle: string
): string[] {
    const clean = stripCssComments(cssText);
    const lowerNeedle = needle.toLowerCase();
    const matchedSelectors: string[] = [];
    const selectorStack: string[] = [];
    let buffer = '';

    for (const ch of clean) {
        if (ch === '{') {
            selectorStack.push(buffer.trim());
            buffer = '';
        } else if (ch === '}') {
            const currentHeader = selectorStack.pop() ?? '';

            if (buffer.toLowerCase().includes(lowerNeedle)) {
                matchedSelectors.push(currentHeader);
            }

            buffer = '';
        } else {
            buffer += ch;
        }
    }

    return matchedSelectors;
}

/**
 * Extract all selector preambles in a CSS file (excluding `@` at-rule headers and declaration values).
 * @param cssText - Raw CSS stylesheet text.
 * @returns Array of CSS selector strings.
 */
function extractCssSelectors(cssText: string): string[] {
    const clean = stripCssComments(cssText);
    const selectors: string[] = [];
    let buffer = '';

    for (const ch of clean) {
        if (ch === '{') {
            const trimmed = buffer.trim();

            if (trimmed.length > 0 && !trimmed.startsWith('@')) {
                selectors.push(trimmed);
            }

            buffer = '';
        } else if (ch === '}' || ch === ';') {
            buffer = '';
        } else {
            buffer += ch;
        }
    }

    return selectors;
}

/**
 * Check whether an unknown value is a non-null, non-array plain object record.
 * @param value - Value to inspect.
 * @returns True when value is a plain object record.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse package.json safely into an unknown record without type assertions.
 * @returns Parsed package.json dependencies and devDependencies key lists.
 */
function readPackageJsonDeps(): Readonly<{
    dependencies: readonly string[];
    devDependencies: readonly string[];
}> {
    const raw: unknown = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
    );

    if (!isPlainObject(raw)) {
        throw new Error('package.json must parse to an object');
    }

    const depVal = raw['dependencies'];
    const devDepVal = raw['devDependencies'];

    if (!isPlainObject(depVal)) {
        throw new Error('package.json must define a dependencies object');
    }

    if (!isPlainObject(devDepVal)) {
        throw new Error('package.json must define a devDependencies object');
    }

    return {
        dependencies: Object.keys(depVal).sort(),
        devDependencies: Object.keys(devDepVal).sort()
    };
}

/**
 * Create a deterministic seeded Mulberry32 PRNG returning floats in [0, 1).
 * @param seed - Initial 32-bit unsigned seed.
 * @returns Stateful PRNG function.
 */
function createSeededRng(seed: number): () => number {
    let state = seed >>> 0;

    return (): number => {
        state = (state + 0x6d2b79f5) >>> 0;

        let t = Math.imul(state ^ (state >>> 15), 1 | state);

        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

describe('TinkerNorth Architecture Contract — Code-Shape AST Rules', () => {
    test('AST detectors catch synthetic ClassExpression, nested ClassDeclaration, anonymous FunctionExpression, and raw-string template classes', () => {
        expect(
            findCodeShapeViolations('synthetic.ts', 'const C = class {};')
        ).toEqual(['synthetic.ts:1: anonymous ClassExpression']);

        expect(
            findCodeShapeViolations(
                'synthetic.ts',
                'function build(): void { class Inner {} }'
            )
        ).toEqual([
            'synthetic.ts:1: nested ClassDeclaration inside function/method'
        ]);

        expect(
            findCodeShapeViolations(
                'synthetic.ts',
                'const fn = function (): void {};'
            )
        ).toEqual(['synthetic.ts:1: standalone anonymous FunctionExpression']);

        expect(
            findCodeShapeViolations(
                'synthetic.ts',
                [
                    'class TopLevel { public run(): void {} }',
                    'const obj = { run(): void {} };',
                    'const arrow = (): void => {};',
                    'function named(): void {}'
                ].join('\n')
            )
        ).toEqual([]);

        expect(
            findTemplateLiteralClassDefinitions(
                'synthetic.e2e.ts',
                'const stub = `class FakeCastRuntime extends Base { play() {} }`;'
            )
        ).toEqual([
            'synthetic.e2e.ts:1: raw-string class definition inside template literal'
        ]);

        expect(
            findTemplateLiteralClassDefinitions(
                'synthetic.e2e.ts',
                'const html = `<div class="player">Ready</div>`;'
            )
        ).toEqual([]);
    });

    test('zero ClassExpression, nested ClassDeclaration, or anonymous FunctionExpression across all src/ and e2e/ TypeScript files', () => {
        const tsFiles = [
            ...collectFiles(path.join(REPO_ROOT, 'src'), (filePath) =>
                filePath.endsWith('.ts')
            ),
            ...collectFiles(path.join(REPO_ROOT, 'e2e'), (filePath) =>
                filePath.endsWith('.ts')
            )
        ];

        expect(tsFiles.length).toBeGreaterThan(0);

        const violations: string[] = [];

        for (const fullPath of tsFiles) {
            const relPath = path.relative(REPO_ROOT, fullPath);
            const content = fs.readFileSync(fullPath, 'utf8');

            violations.push(...findCodeShapeViolations(relPath, content));
        }

        expect(violations).toEqual([]);
    });

    test('zero raw-string JavaScript class definitions inside template literals across e2e/', () => {
        const e2eFiles = collectFiles(path.join(REPO_ROOT, 'e2e'), (filePath) =>
            filePath.endsWith('.ts')
        );

        expect(e2eFiles.length).toBeGreaterThan(0);

        const violations: string[] = [];

        for (const fullPath of e2eFiles) {
            const relPath = path.relative(REPO_ROOT, fullPath);
            const content = fs.readFileSync(fullPath, 'utf8');

            violations.push(
                ...findTemplateLiteralClassDefinitions(relPath, content)
            );
        }

        expect(violations).toEqual([]);
    });
});

describe('TinkerNorth Architecture Contract — Dead-Asset & i18n Parity', () => {
    test('every image asset in src/img/ is referenced in runtime src/ (HTML, CSS, or TS)', () => {
        const imgDir = path.join(REPO_ROOT, 'src', 'img');
        const imgFiles = fs
            .readdirSync(imgDir)
            .filter((name) => !name.startsWith('.'))
            .sort();

        expect(imgFiles.length).toBeGreaterThan(0);

        const runtimeFiles = collectFiles(
            path.join(REPO_ROOT, 'src'),
            (filePath) => /\.(?:css|html|ts)$/.test(filePath),
            (_dirPath, name) => name === '__tests__' || name === 'test'
        );
        const runtimeCorpus = runtimeFiles
            .map((filePath) => fs.readFileSync(filePath, 'utf8'))
            .join('\n');
        const unreferenced = imgFiles.filter(
            (fileName) => !runtimeCorpus.includes(fileName)
        );

        expect(unreferenced).toEqual([]);
    });

    test('MessageKey and SettingsMessageKey have 100% 4-locale parity, identical {placeholder} tokens, and zero dead runtime keys', () => {
        const runtimeFiles = collectFiles(
            path.join(REPO_ROOT, 'src'),
            (filePath) => /\.(?:html|ts)$/.test(filePath),
            (_dirPath, name) => name === '__tests__' || name === 'test'
        );
        const excludedCatalogPaths = new Set([
            path.join(REPO_ROOT, 'src', 'domain', 'i18n.ts'),
            path.join(REPO_ROOT, 'src', 'domain', 'settingsI18n.ts')
        ]);
        const runtimeCorpus = runtimeFiles
            .filter((filePath) => !excludedCatalogPaths.has(filePath))
            .map((filePath) => fs.readFileSync(filePath, 'utf8'))
            .join('\n');

        const catalogs = [
            parseI18nModule('src/domain/i18n.ts', 'MessageKey', 'MESSAGES'),
            parseI18nModule(
                'src/domain/settingsI18n.ts',
                'SettingsMessageKey',
                'SETTINGS_MESSAGES'
            )
        ];

        for (const parsed of catalogs) {
            expect(parsed.keys.length).toBeGreaterThan(0);

            const sortedExpectedKeys = [...parsed.keys].sort();

            for (const locale of SUPPORTED_LOCALES) {
                const localeMap = parsed.catalog.get(locale);

                expect(localeMap).toBeDefined();

                if (localeMap === undefined) {
                    continue;
                }

                expect([...localeMap.keys()].sort()).toEqual(
                    sortedExpectedKeys
                );

                for (const key of sortedExpectedKeys) {
                    const value = localeMap.get(key);

                    expect(value).toBeDefined();
                    expect((value ?? '').trim().length).toBeGreaterThan(0);
                }
            }

            const enMap = parsed.catalog.get('en');

            expect(enMap).toBeDefined();

            if (enMap !== undefined) {
                const placeholderMismatches: string[] = [];

                for (const key of sortedExpectedKeys) {
                    const enTokens = extractPlaceholders(enMap.get(key) ?? '');

                    for (const locale of SUPPORTED_LOCALES) {
                        const localeTokens = extractPlaceholders(
                            parsed.catalog.get(locale)?.get(key) ?? ''
                        );

                        if (
                            JSON.stringify(localeTokens) !==
                            JSON.stringify(enTokens)
                        ) {
                            placeholderMismatches.push(
                                `${locale}.${key}: expected ${JSON.stringify(enTokens)}, got ${JSON.stringify(localeTokens)}`
                            );
                        }
                    }
                }

                expect(placeholderMismatches).toEqual([]);
            }

            const deadKeys = sortedExpectedKeys.filter((key) => {
                const pattern = new RegExp(`["'\`]${key}["'\`]`);

                return !pattern.test(runtimeCorpus);
            });

            expect(deadKeys).toEqual([]);
        }
    });
});

describe('TinkerNorth Architecture Contract — CastOS UI, CSS & CSP Security', () => {
    test('HTML <meta> CSP policies stay in exact lockstep with src/public/_headers (minus frame-ancestors)', () => {
        const indexHtml = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'index.html'),
            'utf8'
        );
        const settingsHtml = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'settings.html'),
            'utf8'
        );
        const headersText = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'public', '_headers'),
            'utf8'
        );
        const indexMetaCsp = extractMetaCsp(indexHtml);
        const settingsMetaCsp = extractMetaCsp(settingsHtml);
        const routes = parseHeadersSpec(headersText);

        expect(indexMetaCsp).not.toBeNull();
        expect(settingsMetaCsp).not.toBeNull();

        const globalHeaders = routes.get('/*');

        expect(globalHeaders?.get('X-Frame-Options')).toBe('DENY');
        expect(globalHeaders?.get('X-Content-Type-Options')).toBe('nosniff');
        expect(globalHeaders?.get('Referrer-Policy')).toBe('no-referrer');

        for (const receiverRoute of ['/', '/index.html']) {
            const routeCsp = routes
                .get(receiverRoute)
                ?.get('Content-Security-Policy');

            expect(routeCsp).toBeDefined();
            expect(routeCsp).toContain("frame-ancestors 'none'");
            expect(stripFrameAncestors(routeCsp ?? '')).toBe(indexMetaCsp);
        }

        for (const settingsRoute of ['/settings', '/settings.html']) {
            const routeCsp = routes
                .get(settingsRoute)
                ?.get('Content-Security-Policy');

            expect(routeCsp).toBeDefined();
            expect(routeCsp).toContain("frame-ancestors 'none'");
            expect(stripFrameAncestors(routeCsp ?? '')).toBe(settingsMetaCsp);
        }
    });

    test('CSS stylesheets forbid backdrop-filter, layout-thrashing @keyframes, filter in @keyframes, and Level 4 range media queries', () => {
        const cssPaths = ['src/css/receiver.css', 'src/css/settings.css'];
        const violations: string[] = [];

        for (const relPath of cssPaths) {
            const rawCss = fs.readFileSync(
                path.join(REPO_ROOT, relPath),
                'utf8'
            );
            const cleanCss = stripCssComments(rawCss);

            if (/(?:-webkit-)?backdrop-filter\s*:/i.test(cleanCss)) {
                violations.push(`${relPath}: forbidden backdrop-filter`);
            }

            if (/@media[^{]*(?:width|height)\s*[<>]=/i.test(cleanCss)) {
                violations.push(
                    `${relPath}: forbidden CSS Level 4 range media query`
                );
            }

            const keyframesBlocks = extractKeyframesBlocks(cleanCss);

            for (const block of keyframesBlocks) {
                const props = extractKeyframeProperties(block.body);

                for (const prop of props) {
                    if (KEYFRAME_LAYOUT_PROPS.has(prop)) {
                        violations.push(
                            `${relPath}: layout-thrashing property '${prop}' inside ${block.header}`
                        );
                    }

                    if (prop === 'filter') {
                        violations.push(
                            `${relPath}: forbidden 'filter' property inside ${block.header}`
                        );
                    }
                }
            }
        }

        expect(violations).toEqual([]);
    });

    test('src/css/receiver.css contains zero dead .paused selectors and keeps radial-gradient strictly inside .tn-lockup-centered', () => {
        const receiverCss = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'css', 'receiver.css'),
            'utf8'
        );
        const selectors = extractCssSelectors(receiverCss);
        const deadPausedSelectors = selectors.filter((selector) =>
            /(?:^|[^A-Za-z0-9_-])\.paused(?![A-Za-z0-9_-])/.test(selector)
        );

        expect(deadPausedSelectors).toEqual([]);

        const radialGradientSelectors = findRuleSelectorsContaining(
            receiverCss,
            'radial-gradient('
        );

        expect(radialGradientSelectors.length).toBeGreaterThan(0);

        const unapprovedRadialSelectors = radialGradientSelectors.filter(
            (selector) => !selector.includes('.tn-lockup-centered')
        );

        expect(unapprovedRadialSelectors).toEqual([]);
    });
});

describe('TinkerNorth Architecture Contract — Documentation Agrees With Code', () => {
    test('package.json has zero runtime dependencies and THIRD_PARTY.md matches devDependencies 1:1', () => {
        const { dependencies, devDependencies } = readPackageJsonDeps();

        expect(dependencies).toEqual([]);
        expect(devDependencies.length).toBeGreaterThan(0);

        const thirdPartyText = fs.readFileSync(
            path.join(REPO_ROOT, 'THIRD_PARTY.md'),
            'utf8'
        );
        const devSectionMatch =
            /### Direct Development Dependencies[^\n]*\n([\s\S]*?)(?:\n### |\n## |$)/.exec(
                thirdPartyText
            );

        expect(devSectionMatch).not.toBeNull();

        const tableText = devSectionMatch?.[1] ?? '';
        const documentedPackages = [
            ...tableText.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)
        ]
            .map((match) => match[1] ?? '')
            .filter((name) => name.length > 0)
            .sort();

        expect(documentedPackages).toEqual(devDependencies);
    });

    test('README.md, SECURITY.md, and CONTRIBUTING.md contain zero stale GitHub Pages, CNAME, or Rollback Pages references', () => {
        const violations: string[] = [];

        for (const docName of DOC_FILES_WITHOUT_GITHUB_PAGES) {
            const text = fs.readFileSync(path.join(REPO_ROOT, docName), 'utf8');

            for (const rule of FORBIDDEN_DOC_PATTERNS) {
                if (rule.pattern.test(text)) {
                    violations.push(`${docName}: stale '${rule.label}'`);
                }
            }
        }

        expect(violations).toEqual([]);
    });

    test('declared pure type-only modules emit zero executable JavaScript when transpiled', () => {
        const nonEmptyModules: string[] = [];

        for (const relPath of PURE_TYPE_ONLY_FILES) {
            const sourceText = fs.readFileSync(
                path.join(REPO_ROOT, relPath),
                'utf8'
            );
            const transpiled = ts.transpileModule(sourceText, {
                compilerOptions: {
                    module: ts.ModuleKind.ESNext,
                    target: ts.ScriptTarget.ES2021,
                    verbatimModuleSyntax: true
                },
                fileName: relPath
            });
            const executable = transpiled.outputText
                .replace(/export\s*\{\s*\};?/g, '')
                .trim();

            if (executable.length > 0) {
                nonEmptyModules.push(`${relPath}: ${executable}`);
            }
        }

        expect(nonEmptyModules).toEqual([]);
    });
});

describe('Cast Message Translator Adversarial & Seeded Fuzzing (ConnectSDK & TinkerNorth)', () => {
    const LEGACY_COMMANDS = [
        'PlayNow',
        'PlayNext',
        'PlayLast',
        'Pause',
        'Unpause',
        'PlayPause',
        'Stop',
        'Seek',
        'NextTrack',
        'PreviousTrack',
        'SetAudioStreamIndex',
        'SetSubtitleStreamIndex',
        'SetRepeatMode',
        'DisplayContent',
        'Shuffle',
        'InstantMix',
        'Identify',
        '__proto__',
        'constructor',
        'toString',
        'UnknownCmd'
    ] as const;

    const TINKERNORTH_COMMANDS = [
        'NextChapter',
        'PreviousChapter',
        'PreviewPreferences',
        'ReloadPreferences',
        'RemoveFromQueue',
        'ReorderQueue',
        'JumpToQueueIndex',
        'SetMediaSourceId',
        'SetPlaybackRate',
        'SetSleepTimer',
        'SetSubtitleOffset',
        'ShuffleQueue',
        'SkipSegment',
        'ToggleStats',
        'UpdatePreferences',
        '__proto__',
        'constructor',
        'valueOf',
        'UnknownCustom'
    ] as const;

    test('resists prototype pollution and hostile payloads across parseLegacyMessage, translateLegacyMessage, and translateTinkerNorthMessage', () => {
        const hostilePayloads: readonly unknown[] = [
            null,
            undefined,
            '',
            '{not-json',
            '[]',
            '42',
            '{"__proto__":{"polluted":true},"command":"PlayNow","serverAddress":"https://jf.example","accessToken":"tok","options":{"__proto__":{"polluted":true}}}',
            '{"command":"UpdatePreferences","preferences":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"tvTheme":"oled"}}',
            '{"command":"PreviewPreferences","preferences":{"__proto__":{"polluted":true},"customAccentHex":"#88C0D0"}}',
            '{"command":"SetSubtitleOffset","deltaMs":999999,"offsetMs":-999999}',
            '{"command":"SetPlaybackRate","playbackRate":1e308}',
            '{"command":"PlayNow","serverAddress":"javascript:alert(1)","accessToken":"tok"}',
            '{"command":"PlayNow","serverAddress":"file:///etc/passwd","accessToken":"tok"}',
            {
                accessToken: 'tok',
                command: 'constructor',
                options: {
                    items: [{ Id: '__proto__', Name: 'constructor' }]
                },
                serverAddress: 'https://jf.example'
            }
        ];

        for (const payload of hostilePayloads) {
            const parsed = parseLegacyMessage(payload);

            if (parsed !== null) {
                expect(Object.isFrozen(parsed)).toBe(true);

                const translated = translateLegacyMessage(
                    parsed,
                    'fallback-dev',
                    '4.5.6',
                    10
                );

                expect(Object.isFrozen(translated)).toBe(true);
            }

            const tnResult = translateTinkerNorthMessage(payload, 10);

            expect(Object.isFrozen(tnResult)).toBe(true);
        }

        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')
        ).toBe(false);
    });

    test('handles 200 deterministic seeded legacy and TinkerNorth message mutations without throwing or polluting Object.prototype', () => {
        const rng = createSeededRng(0xcafebabe);
        const addresses = [
            'https://jellyfin.example',
            'http://192.168.1.50:8096',
            'ftp://bad.example',
            'javascript:void(0)',
            '',
            '   '
        ] as const;

        for (let i = 0; i < 200; i += 1) {
            const legacyCmd =
                LEGACY_COMMANDS[Math.floor(rng() * LEGACY_COMMANDS.length)] ??
                'PlayNow';
            const serverAddress =
                addresses[Math.floor(rng() * addresses.length)] ??
                'https://jellyfin.example';
            const mediaTime =
                i % 11 === 0
                    ? Number.NaN
                    : i % 13 === 0
                      ? Number.POSITIVE_INFINITY
                      : (rng() - 0.25) * 10_000;
            const legacyRaw =
                i % 3 === 0
                    ? JSON.stringify({
                          accessToken: i % 5 === 0 ? '' : `tok-${i}`,
                          command: legacyCmd,
                          maxBitrate:
                              i % 4 === 0 ? -1 : Math.floor(rng() * 1e8),
                          options: {
                              index: Math.floor((rng() - 0.5) * 50),
                              items:
                                  i % 2 === 0
                                      ? [
                                            {
                                                Id: `item-${i}`,
                                                Name: `Title ${i}`
                                            }
                                        ]
                                      : [],
                              position: Math.floor((rng() - 0.5) * 1000)
                          },
                          receiverName: i % 7 === 0 ? null : `TV ${i}`,
                          serverAddress
                      })
                    : {
                          accessToken: `tok-${i}`,
                          command: legacyCmd,
                          options: { raw: i },
                          serverAddress
                      };
            const parsed = parseLegacyMessage(legacyRaw);

            if (parsed !== null) {
                const legacyResult = translateLegacyMessage(
                    parsed,
                    `dev-${i}`,
                    '4.5.6',
                    mediaTime
                );

                expect(Object.isFrozen(legacyResult)).toBe(true);
            }

            const tnCmd =
                TINKERNORTH_COMMANDS[
                    Math.floor(rng() * TINKERNORTH_COMMANDS.length)
                ] ?? 'ToggleStats';
            const tnPayload =
                i % 2 === 0
                    ? JSON.stringify({
                          command: tnCmd,
                          deltaMs: Math.floor((rng() - 0.5) * 50_000),
                          fromIndex: Math.floor((rng() - 0.5) * 20),
                          index: Math.floor((rng() - 0.5) * 20),
                          mediaSourceId: `src-${i}`,
                          minutes: Math.floor((rng() - 0.5) * 300),
                          mode: i % 3 === 0 ? 'minutes' : 'off',
                          playbackRate: rng() * 10 - 2,
                          preferences: {
                              customAccentHex: i % 2 === 0 ? '#88C0D0' : 'bad',
                              tvTheme: i % 2 === 0 ? 'nord' : '__proto__'
                          },
                          toIndex: Math.floor((rng() - 0.5) * 20)
                      })
                    : { command: tnCmd, options: { value: rng() } };
            const tnResult = translateTinkerNorthMessage(tnPayload, mediaTime);

            expect(Object.isFrozen(tnResult)).toBe(true);
        }

        expect(
            Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')
        ).toBe(false);
    });
});
