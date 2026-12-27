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
import { MESSAGES } from '../domain/i18n';
import { SETTINGS_MESSAGES } from '../domain/settingsI18n';

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..'
);

const SUPPORTED_LOCALES = ['de', 'en', 'es', 'fr'] as const;

type LocaleKey = (typeof SUPPORTED_LOCALES)[number];

const TYPE_GUARD_FILES = [
    'src/jellyfin/types.ts',
    'src/cast/types.ts',
    'src/domain/stateTypes.ts'
] as const;

const DELETED_DEAD_SYMBOLS = [
    'QuickConnectResult',
    'JellyfinWebSocketMessage',
    'errorBanner',
    'syncPlayGroupId',
    '#error-toast'
] as const;

const MAX_CASTOS_BOX_SHADOW_BLUR_PX = 24;

const CSS_LENGTH_TOKEN_PATTERN =
    /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(px|rem|em|vw|vh|vmin|vmax|ch|ex|cm|mm|in|pt|pc|%)?$/i;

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
 * Determine whether an AST expression passes a raw string or template literal as a user-facing message.
 * @param expr - Argument AST expression to inspect.
 * @param allowEmptyString - True when an empty string literal '' is permitted (e.g. clearing status).
 * @returns True when the expression contains a disallowed raw string/template literal.
 */
function containsRawMessageLiteral(
    expr: ts.Expression,
    allowEmptyString: boolean
): boolean {
    if (ts.isParenthesizedExpression(expr)) {
        return containsRawMessageLiteral(expr.expression, allowEmptyString);
    }

    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
        return !(allowEmptyString && expr.text === '');
    }

    if (ts.isTemplateExpression(expr)) {
        return true;
    }

    if (ts.isConditionalExpression(expr)) {
        return (
            containsRawMessageLiteral(expr.whenTrue, allowEmptyString) ||
            containsRawMessageLiteral(expr.whenFalse, allowEmptyString)
        );
    }

    if (
        ts.isBinaryExpression(expr) &&
        expr.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
        return (
            containsRawMessageLiteral(expr.left, false) ||
            containsRawMessageLiteral(expr.right, false)
        );
    }

    return false;
}

/**
 * Inspect a settings UI TypeScript module for raw string literals passed to showStatus(...) or new SettingsAppError(...).
 * @param fileName - Display file path for diagnostic messages.
 * @param sourceText - TypeScript source content.
 * @returns List of human-readable violation strings (empty when compliant).
 */
function findHardcodedSettingsMessageViolations(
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
     * Visit AST nodes checking showStatus(...) calls and new SettingsAppError(...) constructions.
     * @param node - Current AST node.
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
            const isShowStatus =
                (ts.isIdentifier(node.expression) &&
                    node.expression.text === 'showStatus') ||
                (ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === 'showStatus');
            const messageArg = node.arguments[1];

            if (
                isShowStatus &&
                messageArg !== undefined &&
                containsRawMessageLiteral(messageArg, true)
            ) {
                violations.push(
                    `${fileName}:${getLineNumber(sourceFile, messageArg)}: hardcoded string literal passed to showStatus(...)`
                );
            }
        }

        if (ts.isNewExpression(node)) {
            const isSettingsAppError =
                (ts.isIdentifier(node.expression) &&
                    node.expression.text === 'SettingsAppError') ||
                (ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === 'SettingsAppError');
            const messageArg = node.arguments?.[0];

            if (
                isSettingsAppError &&
                messageArg !== undefined &&
                containsRawMessageLiteral(messageArg, false)
            ) {
                violations.push(
                    `${fileName}:${getLineNumber(sourceFile, messageArg)}: hardcoded string literal passed to new SettingsAppError(...)`
                );
            }
        }

        ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    return violations;
}

/**
 * Inspect TypeScript source text via the compiler AST for forbidden `waitForTimeout(...)` calls.
 * @param fileName - Display file path for diagnostic messages.
 * @param sourceText - TypeScript source content.
 * @returns List of human-readable violation strings (empty when compliant).
 */
function findWaitForTimeoutCalls(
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
     * Visit AST nodes flagging any call to waitForTimeout.
     * @param node - Current AST node.
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
            const expr = node.expression;
            const isWaitForTimeout =
                (ts.isPropertyAccessExpression(expr) &&
                    expr.name.text === 'waitForTimeout') ||
                (ts.isIdentifier(expr) && expr.text === 'waitForTimeout') ||
                (ts.isElementAccessExpression(expr) &&
                    ts.isStringLiteral(expr.argumentExpression) &&
                    expr.argumentExpression.text === 'waitForTimeout');

            if (isWaitForTimeout) {
                violations.push(
                    `${fileName}:${getLineNumber(sourceFile, node)}: forbidden waitForTimeout(...) call`
                );
            }
        }

        ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    return violations;
}

/**
 * Extract top-level exported interface and type alias declaration names (excluding re-export declarations).
 * @param fileName - Display file path.
 * @param sourceText - TypeScript source content.
 * @returns Sorted list of locally declared exported interface/type names.
 */
function extractExportedTypeNames(
    fileName: string,
    sourceText: string
): string[] {
    const sourceFile = ts.createSourceFile(
        fileName,
        sourceText,
        ts.ScriptTarget.Latest,
        true
    );
    const names: string[] = [];

    for (const stmt of sourceFile.statements) {
        if (
            !ts.isInterfaceDeclaration(stmt) &&
            !ts.isTypeAliasDeclaration(stmt)
        ) {
            continue;
        }

        const hasExportModifier =
            stmt.modifiers?.some(
                (mod) => mod.kind === ts.SyntaxKind.ExportKeyword
            ) ?? false;

        if (hasExportModifier) {
            names.push(stmt.name.text);
        }
    }

    return names.sort();
}

/**
 * Verify 4-locale key parity, non-empty values, identical placeholder tokens, and zero dead runtime keys for an i18n catalog.
 * @param catalogName - Human-readable catalog identifier for diagnostic output.
 * @param catalog - Per-locale message catalog imported from the i18n module.
 * @param runtimeCorpus - Combined runtime source text excluding i18n catalog files.
 */
function assertI18nCatalogContract(
    catalogName: string,
    catalog: Readonly<Record<LocaleKey, Readonly<Record<string, string>>>>,
    runtimeCorpus: string
): void {
    expect(Object.keys(catalog).sort()).toEqual([...SUPPORTED_LOCALES].sort());

    const localeMaps = new Map<LocaleKey, Map<string, string>>();

    for (const locale of SUPPORTED_LOCALES) {
        localeMaps.set(locale, new Map(Object.entries(catalog[locale])));
    }

    const enMap = localeMaps.get('en');

    expect(enMap).toBeDefined();

    if (enMap === undefined) {
        return;
    }

    const sortedExpectedKeys = [...enMap.keys()].sort();

    expect(sortedExpectedKeys.length).toBeGreaterThan(0);

    for (const locale of SUPPORTED_LOCALES) {
        const localeMap = localeMaps.get(locale);

        expect(localeMap).toBeDefined();

        if (localeMap === undefined) {
            continue;
        }

        expect([...localeMap.keys()].sort()).toEqual(sortedExpectedKeys);

        for (const key of sortedExpectedKeys) {
            const value = localeMap.get(key);

            expect(value).toBeDefined();
            expect((value ?? '').trim().length).toBeGreaterThan(0);
        }
    }

    const placeholderMismatches: string[] = [];

    for (const key of sortedExpectedKeys) {
        const enTokens = extractPlaceholders(enMap.get(key) ?? '');

        for (const locale of SUPPORTED_LOCALES) {
            const localeTokens = extractPlaceholders(
                localeMaps.get(locale)?.get(key) ?? ''
            );

            if (JSON.stringify(localeTokens) !== JSON.stringify(enTokens)) {
                placeholderMismatches.push(
                    `${catalogName}.${locale}.${key}: expected ${JSON.stringify(enTokens)}, got ${JSON.stringify(localeTokens)}`
                );
            }
        }
    }

    expect(placeholderMismatches).toEqual([]);

    const deadKeys = sortedExpectedKeys.filter((key) => {
        const pattern = new RegExp(`["'\`]${key}["'\`]`);

        return !pattern.test(runtimeCorpus);
    });

    expect(deadKeys).toEqual([]);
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
 * Split a CSS value on top-level commas (outside nested parentheses).
 * @param value - Raw CSS declaration value.
 * @returns Array of trimmed top-level comma-separated segments.
 */
function splitTopLevelCommas(value: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';

    for (const ch of value) {
        if (ch === '(') {
            depth += 1;
            current += ch;
        } else if (ch === ')') {
            depth = Math.max(0, depth - 1);
            current += ch;
        } else if (ch === ',' && depth === 0) {
            parts.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }

    const tail = current.trim();

    if (tail.length > 0) {
        parts.push(tail);
    }

    return parts;
}

/**
 * Replace parenthesized CSS function expressions with spaces so length tokens can be scanned cleanly.
 * @param layer - Single CSS shadow layer string.
 * @returns Layer text with all parenthesized spans removed.
 */
function stripParenthesizedFunctions(layer: string): string {
    let depth = 0;
    let result = '';

    for (const ch of layer) {
        if (ch === '(') {
            depth += 1;
            result += ' ';
        } else if (ch === ')') {
            depth = Math.max(0, depth - 1);
            result += ' ';
        } else if (depth === 0) {
            result += ch;
        }
    }

    return result;
}

/**
 * Parse a CSS blur-radius length token into pixels (returns Infinity for non-zero non-px units).
 * @param token - CSS length token (e.g. '0', '14px', '24px').
 * @returns Numeric blur radius in pixels.
 */
function parseCssBlurPx(token: string): number {
    const match = CSS_LENGTH_TOKEN_PATTERN.exec(token);

    if (match === null) {
        return Number.POSITIVE_INFINITY;
    }

    const numeric = Number.parseFloat(token);
    const unit = (match[1] ?? '').toLowerCase();

    if (numeric === 0) {
        return 0;
    }

    if (unit === 'px') {
        return numeric;
    }

    return Number.POSITIVE_INFINITY;
}

/**
 * Inspect CSS text for forbidden `filter: blur(...)` or `filter: brightness(...)` declarations.
 * @param cssText - Raw CSS stylesheet text.
 * @returns List of human-readable violation strings.
 */
function findForbiddenFilterBlurOrBrightness(cssText: string): string[] {
    const clean = stripCssComments(cssText);
    const violations: string[] = [];
    const filterDeclRegex = /(?:^|[;{\s])filter\s*:\s*([^;{}]+)/gi;
    let match = filterDeclRegex.exec(clean);

    while (match !== null) {
        const rawValue = (match[1] ?? '').trim();

        if (/\b(?:blur|brightness)\s*\(/i.test(rawValue)) {
            violations.push(`forbidden filter declaration: ${rawValue}`);
        }

        match = filterDeclRegex.exec(clean);
    }

    return violations;
}

/**
 * Inspect CSS text for any `box-shadow` layer whose blur radius (3rd length token) exceeds `maxBlurPx`.
 * @param cssText - Raw CSS stylesheet text.
 * @param maxBlurPx - Maximum permitted blur radius in pixels.
 * @returns List of human-readable violation strings.
 */
function findBoxShadowBlurViolations(
    cssText: string,
    maxBlurPx: number
): string[] {
    const clean = stripCssComments(cssText);
    const violations: string[] = [];
    const shadowDeclRegex = /(?:^|[;{\s])box-shadow\s*:\s*([^;{}]+)/gi;
    let match = shadowDeclRegex.exec(clean);

    while (match !== null) {
        const rawValue = (match[1] ?? '').trim();

        if (rawValue.toLowerCase() !== 'none') {
            for (const layer of splitTopLevelCommas(rawValue)) {
                const stripped = stripParenthesizedFunctions(layer);
                const tokens = stripped
                    .split(/\s+/)
                    .filter((token) => token.length > 0);
                const lengthTokens = tokens.filter((token) =>
                    CSS_LENGTH_TOKEN_PATTERN.test(token)
                );
                const blurToken = lengthTokens[2];

                if (blurToken !== undefined) {
                    const blurPx = parseCssBlurPx(blurToken);

                    if (blurPx > maxBlurPx) {
                        violations.push(
                            `box-shadow blur '${blurToken}' exceeds ${maxBlurPx}px in '${layer.replace(/\s+/g, ' ')}'`
                        );
                    }
                }
            }
        }

        match = shadowDeclRegex.exec(clean);
    }

    return violations;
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
    }, 30_000);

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
    }, 30_000);

    test('AST waitForTimeout detector catches synthetic waitForTimeout calls and ignores comments or deterministic waits', () => {
        expect(
            findWaitForTimeoutCalls(
                'synthetic.spec.ts',
                [
                    'await page.waitForTimeout(250);',
                    'waitForTimeout(100);',
                    'await page["waitForTimeout"](50);',
                    '// waitForTimeout(999) inside comment is ignored',
                    'await expect.poll(() => ready).toBe(true);'
                ].join('\n')
            )
        ).toEqual([
            'synthetic.spec.ts:1: forbidden waitForTimeout(...) call',
            'synthetic.spec.ts:2: forbidden waitForTimeout(...) call',
            'synthetic.spec.ts:3: forbidden waitForTimeout(...) call'
        ]);
    });

    test('zero waitForTimeout calls across all e2e/ TypeScript files', () => {
        const e2eFiles = collectFiles(path.join(REPO_ROOT, 'e2e'), (filePath) =>
            filePath.endsWith('.ts')
        );

        expect(e2eFiles.length).toBeGreaterThan(0);

        const violations: string[] = [];

        for (const fullPath of e2eFiles) {
            const relPath = path.relative(REPO_ROOT, fullPath);
            const content = fs.readFileSync(fullPath, 'utf8');

            violations.push(...findWaitForTimeoutCalls(relPath, content));
        }

        expect(violations).toEqual([]);
    }, 30_000);
});

describe('TinkerNorth Architecture Contract — Dead-Asset, Dead-Type & i18n Parity', () => {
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

    test('MESSAGES and SETTINGS_MESSAGES have 100% 4-locale parity, identical {placeholder} tokens, and zero dead runtime keys', () => {
        const i18nDir = path.join(REPO_ROOT, 'src', 'domain', 'i18n');
        const settingsI18nDir = path.join(
            REPO_ROOT,
            'src',
            'domain',
            'settingsI18n'
        );
        const excludedCatalogPaths = new Set([
            path.join(REPO_ROOT, 'src', 'domain', 'i18n.ts'),
            path.join(REPO_ROOT, 'src', 'domain', 'settingsI18n.ts')
        ]);
        const runtimeFiles = collectFiles(
            path.join(REPO_ROOT, 'src'),
            (filePath) => /\.(?:html|ts)$/.test(filePath),
            (_dirPath, name) => name === '__tests__' || name === 'test'
        );
        const runtimeCorpus = runtimeFiles
            .filter(
                (filePath) =>
                    !excludedCatalogPaths.has(filePath) &&
                    !filePath.startsWith(`${i18nDir}${path.sep}`) &&
                    !filePath.startsWith(`${settingsI18nDir}${path.sep}`)
            )
            .map((filePath) => fs.readFileSync(filePath, 'utf8'))
            .join('\n');

        assertI18nCatalogContract('MESSAGES', MESSAGES, runtimeCorpus);
        assertI18nCatalogContract(
            'SETTINGS_MESSAGES',
            SETTINGS_MESSAGES,
            runtimeCorpus
        );
    });

    test('hardcoded English guard catches raw string literals in showStatus(...) / new SettingsAppError(...) and verifies zero violations in src/ui/settings/**', () => {
        expect(
            findHardcodedSettingsMessageViolations(
                'synthetic.settings.ts',
                [
                    "this.showStatus('error', 'Hardcoded error');",
                    'this.ctx.showStatus("info", `Hardcoded template`);',
                    'showStatus("info", `Failed: ${code}`);',
                    "this.showStatus('info', cond ? 'Oops' : ts('statusSavedPrefs', locale));",
                    "throw new SettingsAppError('Hardcoded message');",
                    'throw new SettingsAppError(`Hardcoded template`);',
                    "this.showStatus('info', '');",
                    "this.showStatus('info', ts('statusSavingPrefs', locale));",
                    "this.showStatus('error', settingsError.message);",
                    "throw new SettingsAppError(ts('errAuthFailed', locale));"
                ].join('\n')
            )
        ).toEqual([
            'synthetic.settings.ts:1: hardcoded string literal passed to showStatus(...)',
            'synthetic.settings.ts:2: hardcoded string literal passed to showStatus(...)',
            'synthetic.settings.ts:3: hardcoded string literal passed to showStatus(...)',
            'synthetic.settings.ts:4: hardcoded string literal passed to showStatus(...)',
            'synthetic.settings.ts:5: hardcoded string literal passed to new SettingsAppError(...)',
            'synthetic.settings.ts:6: hardcoded string literal passed to new SettingsAppError(...)'
        ]);

        const settingsFiles = [
            path.join(REPO_ROOT, 'src', 'ui', 'settingsApp.ts'),
            ...collectFiles(
                path.join(REPO_ROOT, 'src', 'ui', 'settings'),
                (filePath) => filePath.endsWith('.ts')
            )
        ];

        expect(settingsFiles.length).toBeGreaterThan(1);

        const violations: string[] = [];

        for (const fullPath of settingsFiles) {
            const relPath = path.relative(REPO_ROOT, fullPath);
            const content = fs.readFileSync(fullPath, 'utf8');

            violations.push(
                ...findHardcodedSettingsMessageViolations(relPath, content)
            );
        }

        expect(violations).toEqual([]);
    });

    test('exported types in src/jellyfin/types.ts, src/cast/types.ts, and src/domain/stateTypes.ts are all referenced and deleted dead symbols do not exist in runtime src/', () => {
        expect(
            extractExportedTypeNames(
                'synthetic.types.ts',
                [
                    "export type * from '../domain/jellyfinTypes';",
                    "export type { Foo as Bar } from '../domain/jellyfinTypes';",
                    'export interface LocalInterface { readonly id: string; }',
                    'export type LocalAlias = string;',
                    'interface InternalOnly { readonly id: string; }'
                ].join('\n')
            )
        ).toEqual(['LocalAlias', 'LocalInterface']);

        const runtimeTsFiles = collectFiles(
            path.join(REPO_ROOT, 'src'),
            (filePath) => filePath.endsWith('.ts'),
            (_dirPath, name) => name === '__tests__' || name === 'test'
        );
        const runtimeTsContents = new Map<string, string>();

        for (const fullPath of runtimeTsFiles) {
            runtimeTsContents.set(fullPath, fs.readFileSync(fullPath, 'utf8'));
        }

        const unreferencedTypes: string[] = [];

        for (const relPath of TYPE_GUARD_FILES) {
            const targetPath = path.join(REPO_ROOT, relPath);
            const sourceText = runtimeTsContents.get(targetPath) ?? '';
            const exportedNames = extractExportedTypeNames(relPath, sourceText);
            const otherRuntimeCorpus = [...runtimeTsContents.entries()]
                .filter(([filePath]) => filePath !== targetPath)
                .map(([, text]) => text)
                .join('\n');

            for (const typeName of exportedNames) {
                if (!new RegExp(`\\b${typeName}\\b`).test(otherRuntimeCorpus)) {
                    unreferencedTypes.push(`${relPath}: ${typeName}`);
                }
            }
        }

        expect(unreferencedTypes).toEqual([]);

        const runtimeAssetFiles = collectFiles(
            path.join(REPO_ROOT, 'src'),
            (filePath) => /\.(?:css|html|ts)$/.test(filePath),
            (_dirPath, name) => name === '__tests__' || name === 'test'
        );
        const resurrectedSymbols: string[] = [];

        for (const fullPath of runtimeAssetFiles) {
            const relPath = path.relative(REPO_ROOT, fullPath);
            const content = fs.readFileSync(fullPath, 'utf8');

            for (const symbol of DELETED_DEAD_SYMBOLS) {
                if (content.includes(symbol)) {
                    resurrectedSymbols.push(`${relPath}: ${symbol}`);
                }
            }
        }

        expect(resurrectedSymbols).toEqual([]);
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

    test('src/css/receiver.css forbids filter: blur()/brightness() and keeps every box-shadow blur radius <= 24px', () => {
        expect(
            findForbiddenFilterBlurOrBrightness(
                [
                    '.ok { filter: drop-shadow(0 2px 8px rgb(0 0 0 / 80%)); }',
                    '.none { filter: none; }',
                    '.badBlur { filter: blur(12px); }',
                    '.badBrightness { filter: brightness(0.6); }',
                    '.badChain { filter: drop-shadow(0 2px 6px #000) blur(4px); }'
                ].join('\n')
            )
        ).toEqual([
            'forbidden filter declaration: blur(12px)',
            'forbidden filter declaration: brightness(0.6)',
            'forbidden filter declaration: drop-shadow(0 2px 6px #000) blur(4px)'
        ]);

        expect(
            findBoxShadowBlurViolations(
                [
                    '.ok { box-shadow: 0 10px 24px rgb(0 0 0 / 68%); }',
                    '.okSpread { box-shadow: 0 0 0 32px var(--tn-accent-glow); }',
                    '.okMulti { box-shadow: 0 0 0 3px var(--tn-accent-glow), 0 12px 24px rgba(0, 0, 0, 0.7); }',
                    '.badSingle { box-shadow: 0 10px 25px rgb(0 0 0 / 70%); }',
                    '.badMulti { box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5), inset 0 8px 36px rgba(0, 0, 0, 0.8); }'
                ].join('\n'),
                MAX_CASTOS_BOX_SHADOW_BLUR_PX
            )
        ).toEqual([
            "box-shadow blur '25px' exceeds 24px in '0 10px 25px rgb(0 0 0 / 70%)'",
            "box-shadow blur '36px' exceeds 24px in 'inset 0 8px 36px rgba(0, 0, 0, 0.8)'"
        ]);

        const receiverCss = fs.readFileSync(
            path.join(REPO_ROOT, 'src', 'css', 'receiver.css'),
            'utf8'
        );

        expect(findForbiddenFilterBlurOrBrightness(receiverCss)).toEqual([]);
        expect(
            findBoxShadowBlurViolations(
                receiverCss,
                MAX_CASTOS_BOX_SHADOW_BLUR_PX
            )
        ).toEqual([]);
    });
});

describe('TinkerNorth Architecture Contract — CI & Supply-Chain Hardening', () => {
    test('.github/workflows/codeql.yml analyzes javascript-typescript, python, and actions', () => {
        const codeqlYml = fs.readFileSync(
            path.join(REPO_ROOT, '.github', 'workflows', 'codeql.yml'),
            'utf8'
        );
        const requiredLanguages = [
            'javascript-typescript',
            'python',
            'actions'
        ] as const;

        for (const lang of requiredLanguages) {
            expect(codeqlYml).toMatch(
                new RegExp(`^\\s*-\\s*['"]?${lang}['"]?\\s*$`, 'm')
            );
        }
    });

    test('.github/dependabot.yml specifies cooldown for both npm and github-actions', () => {
        const dependabotYml = fs.readFileSync(
            path.join(REPO_ROOT, '.github', 'dependabot.yml'),
            'utf8'
        );
        const sections = dependabotYml.split(
            /^\s*-\s+package-ecosystem\s*:\s*/m
        );
        const ecosystemBlocks = new Map<string, string>();

        for (const section of sections.slice(1)) {
            const ecoMatch = /^['"]?([a-z0-9-]+)['"]?/i.exec(section.trim());
            const ecoName = ecoMatch?.[1];

            if (ecoName !== undefined) {
                ecosystemBlocks.set(ecoName, section);
            }
        }

        for (const ecosystem of ['npm', 'github-actions'] as const) {
            const block = ecosystemBlocks.get(ecosystem);

            expect(block).toBeDefined();
            expect(block ?? '').toMatch(/^\s+cooldown\s*:/m);
            expect(block ?? '').toMatch(/^\s+default-days\s*:\s*[1-9]\d*/m);
        }
    });

    test('CI and release require the same isolated, digest-pinned Jellyfin playback checks', () => {
        const workflows = path.join(REPO_ROOT, '.github', 'workflows');
        const release = fs.readFileSync(
            path.join(workflows, 'release.yml'),
            'utf8'
        );
        const ci = fs.readFileSync(path.join(workflows, 'ci.yml'), 'utf8');
        const contract = fs.readFileSync(
            path.join(workflows, '_jellyfin.yml'),
            'utf8'
        );
        const script = fs.readFileSync(
            path.join(REPO_ROOT, 'scripts', 'jellyfin-contract.sh'),
            'utf8'
        );

        for (const workflow of [ci, release]) {
            expect(workflow).toContain(
                'uses: ./.github/workflows/_jellyfin.yml'
            );
        }

        const buildJob = release
            .split('  build-and-verify:')[1]
            ?.split('    runs-on:')[0];

        expect(buildJob).toContain('      - jellyfin');
        expect(contract).toContain('run: sh scripts/jellyfin-contract.sh');
        expect(script).toMatch(
            /jellyfin\/jellyfin:[^@]+@sha256:[a-f0-9]{64}'/u
        );
        expect(script).toContain('--network=none');
    });

    test('.github/workflows/ci.yml runs shellcheck, ruff, and mypy', () => {
        const ciYml = fs.readFileSync(
            path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
            'utf8'
        );
        const activeLines = ciYml
            .split(/\r?\n/)
            .filter((line) => !line.trimStart().startsWith('#'))
            .join('\n');

        expect(activeLines).toMatch(/\bshellcheck\b/);
        expect(activeLines).toMatch(/\bruff\s+check\b/);
        expect(activeLines).toMatch(/\bruff\s+format\s+--check\b/);
        expect(activeLines).toMatch(/\bmypy\b/);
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
