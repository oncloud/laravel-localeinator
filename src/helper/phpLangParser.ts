import fs, { type Dirent, type Stats } from 'node:fs';
import path from 'node:path';
import { Engine } from 'php-parser';

const parser = new Engine({ parser: { suppressErrors: false } });

type StaticValue = string | number | boolean | null | StaticValue[] | { [key: string]: StaticValue };

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const isUnknownArray = (value: unknown): value is unknown[] => Array.isArray(value);

const unsupportedExpression = (node: unknown): never => {
    const kind = isRecord(node) ? node.kind : undefined;
    throw new Error('Unsupported PHP expression: ' + String(kind ?? 'unknown'));
};

// Validate PHP spelling before removing separators: php-parser can represent
// invalid tokens such as 08 or 1_ as number nodes. PHP's scanner permits a
// separator between any digits (including 0_7 in legacy octal notation).
// https://www.php.net/manual/en/language.types.integer.php
// https://www.php.net/manual/en/language.types.float.php
const integerLiteralPattern = /^(?:0|[1-9][0-9]*(?:_[0-9]+)*|0(?:_?[0-7])+|0[oO][0-7]+(?:_[0-7]+)*|0[xX][0-9a-fA-F]+(?:_[0-9a-fA-F]+)*|0[bB][01]+(?:_[01]+)*)$/;
const decimalDigits = String.raw`[0-9]+(?:_[0-9]+)*`;
const decimalFraction = String.raw`(?:${decimalDigits}\.(?:${decimalDigits})?|\.${decimalDigits})`;
const floatLiteralPattern = new RegExp(String.raw`^(?:${decimalFraction}(?:[eE][+-]?${decimalDigits})?|${decimalDigits}[eE][+-]?${decimalDigits})$`);

// The parser's declarations describe a broad AST. Validate the fields used by
// this deliberately small static-expression whitelist before reading them.
const staticValue = (node: unknown): StaticValue => {
    if (!isRecord(node)) return unsupportedExpression(node);

    switch (node.kind) {
        case 'string':
        case 'nowdoc':
            if (typeof node.value === 'string') return node.value;
            break;
        case 'boolean':
            if (typeof node.value === 'boolean') return node.value;
            break;
        case 'number': {
            if (typeof node.value !== 'string') break;
            const integerLiteral = integerLiteralPattern.test(node.value);
            if (!integerLiteral && !floatLiteralPattern.test(node.value)) break;
            const literal = node.value.replace(/_/g, '');
            // PHP permits a leading zero to denote octal. JavaScript Number()
            // would otherwise interpret e.g. 012 as decimal 12.
            const number = /^0[0-7]+$/.test(literal)
                ? Number.parseInt(literal, 8)
                : Number(literal);
            if (Number.isFinite(number) && (!integerLiteral || Number.isSafeInteger(number))) return number;
            break;
        }
        case 'nullkeyword':
            return null;
        case 'unary':
            if ((node.type === '+' || node.type === '-') && isRecord(node.what) && node.what.kind === 'number') {
                const number = staticValue(node.what);
                if (typeof number === 'number') return node.type === '-' ? -number : number;
            }
            break;
        case 'bin':
            if (node.type === '.') {
                const left = staticValue(node.left);
                const right = staticValue(node.right);
                if (typeof left === 'string' && typeof right === 'string') return left + right;
            }
            break;
        case 'array': {
            if (!isUnknownArray(node.items)) break;
            const entries = new Map<string, StaticValue>();
            let nextIndex: number | undefined;
            for (const item of node.items) {
                if (!isRecord(item) || item.kind !== 'entry' || item.byRef || item.unpack) {
                    throw new Error('Unsupported PHP array entry');
                }
                let key: StaticValue = item.key === null ? nextIndex ?? 0 : staticValue(item.key);
                if (typeof key === 'string' && /^(?:0|-?[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key))) {
                    key = Number(key);
                }
                if (typeof key !== 'string' && (typeof key !== 'number' || !Number.isSafeInteger(key))) {
                    throw new Error('Expected a literal string or integer PHP array key');
                }
                // PHP 8.3+ appends after the greatest integer key even when it
                // is negative. String keys do not establish an integer index.
                if (typeof key === 'number') nextIndex = nextIndex === undefined ? key + 1 : Math.max(nextIndex, key + 1);
                entries.set(String(key), staticValue(item.value));
            }
            // PHP arrays with consecutive zero-based keys are JSON arrays.
            if (entries.size && [...entries.keys()].every((key, i) => key === String(i))) {
                return [...entries.values()];
            }
            return Object.fromEntries(entries);
        }
    }
    return unsupportedExpression(node);
};

const isIgnorableStatement = (node: unknown): boolean => {
    if (!isRecord(node)) return false;
    if (node.kind === 'noop') return true;
    if (node.kind !== 'declare' || node.mode !== 'none' ||
        !isUnknownArray(node.children) || node.children.length !== 0 ||
        !isUnknownArray(node.directives) || node.directives.length !== 1) return false;

    const directive = node.directives[0];
    if (!isRecord(directive) || !isRecord(directive.key) || !isRecord(directive.value)) return false;
    return directive.key.name === 'strict_types' && directive.value.kind === 'number' &&
        (directive.value.value === '0' || directive.value.value === '1');
};

const readTranslationsFromFile = (file: string): StaticValue => {
    try {
        // The upstream declaration requires a filename; "eval" is its existing
        // runtime default when the filename argument is omitted.
        const ast: unknown = parser.parseCode(fs.readFileSync(file, 'utf8'), 'eval');
        if (!isRecord(ast) || !isUnknownArray(ast.children)) {
            throw new Error('Expected a file returning a literal PHP array');
        }
        const statements = ast.children.filter(node => !isIgnorableStatement(node));
        const statement = statements[0];
        if (statements.length !== 1 || !isRecord(statement) || statement.kind !== 'return' ||
            !isRecord(statement.expr) || statement.expr.kind !== 'array') {
            throw new Error('Expected a file returning a literal PHP array');
        }
        return staticValue(statement.expr);
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(file + ': ' + message, { cause: error });
    }
};

const entryType = (entry: Dirent, file: string): Dirent | Stats => entry.isSymbolicLink() ? fs.statSync(file) : entry;

const parseLangFiles = (
    langPath: string,
    ancestors: ReadonlySet<string> = new Set<string>(),
    groups?: ReadonlySet<string>,
): Record<string, StaticValue> => {
    const realPath = fs.realpathSync(langPath);
    if (ancestors.has(realPath)) {
        throw new Error('Cyclic translation directory: ' + langPath);
    }
    const nextAncestors = new Set(ancestors).add(realPath);
    const translations = new Map<string, StaticValue>();
    const entries = fs.readdirSync(langPath, { withFileTypes: true })
        .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

    for (const entry of entries) {
        const file = path.join(langPath, entry.name);
        const type = entryType(entry, file);
        if (!type.isDirectory() && !(type.isFile() && entry.name.endsWith('.php'))) continue;
        const key = type.isDirectory() ? entry.name : path.basename(entry.name, '.php');
        if (groups && !groups.has(key)) continue;
        if (translations.has(key)) {
            throw new Error('Conflicting translation group: ' + file);
        }
        translations.set(key, type.isDirectory() ? parseLangFiles(file, nextAncestors) : readTranslationsFromFile(file));
    }
    return Object.fromEntries(translations);
};

const readExistingJson = (file: string): Record<string, unknown> => {
    if (!fs.existsSync(file)) return {};
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(data)) {
        throw new Error(file + ': Expected a JSON object');
    }
    return data;
};

export const main = (langPath: string = 'lang'): void => {
    const languages = fs.readdirSync(langPath, { withFileTypes: true })
        .filter(entry => entry.name !== 'vendor' && entryType(entry, path.join(langPath, entry.name)).isDirectory())
        .map(entry => entry.name).sort();

    // Parse and validate every input before writing anything. Retain unrelated
    // JSON-only translation keys; PHP group keys are regenerated on every run.
    const results = languages.map(lang => {
        const file = path.join(langPath, lang + '.json');
        return {
            lang, file,
            data: { ...readExistingJson(file), ...parseLangFiles(path.join(langPath, lang)) },
        };
    });
    for (const { lang, file, data } of results) {
        fs.writeFileSync(file, JSON.stringify(data, null, 2));
        console.log('Successfully parsed "' + lang + '" translations.');
    }
};

export interface TranslationTypeOptions {
    /** Restrict PHP groups. JSON keys are independent of this filter. */
    groups?: readonly string[];
    /** Restrict exact JSON keys; an empty list excludes all JSON-only keys. */
    jsonKeys?: readonly string[];
}

const addStringKeys = (value: unknown, key: string, keys: Set<string>): void => {
    if (typeof value === 'string') {
        keys.add(key);
    } else if (isRecord(value) || isUnknownArray(value)) {
        for (const [childKey, child] of Object.entries(value)) {
            addStringKeys(child, key + '.' + childKey, keys);
        }
    }
};

const typeUnion = (name: string, values: readonly string[]): string => {
    const literals = values.map(value => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
    return literals.length
        ? 'export type ' + name + ' =\n' + literals.map(value => '    | ' + value).join('\n') + ';\n'
        : 'export type ' + name + ' = never;\n';
};

/** Generate a catalog snapshot without changing any locale JSON files. */
export const generateTranslationTypes = (
    langPath: string,
    outputFile: string,
    options: TranslationTypeOptions = {},
): void => {
    if (!outputFile.endsWith('.d.ts')) throw new Error('Type output must end with .d.ts');

    const directories = new Set<string>();
    const languages = new Set<string>();
    for (const entry of fs.readdirSync(langPath, { withFileTypes: true })) {
        if (entry.name === 'vendor') continue;
        const type = entryType(entry, path.join(langPath, entry.name));
        if (type.isDirectory()) {
            directories.add(entry.name);
            languages.add(entry.name);
        } else if (type.isFile() && entry.name.endsWith('.json')) {
            const locale = path.basename(entry.name, '.json');
            if (locale && locale !== 'vendor') languages.add(locale);
        }
    }

    const keys = new Set<string>();
    const groups = options.groups === undefined ? undefined : new Set(options.groups);
    const sortedLanguages = [...languages].sort();
    const catalogLanguages: string[] = [];
    for (const locale of sortedLanguages) {
        const jsonFile = path.join(langPath, locale + '.json');
        const existing = readExistingJson(jsonFile);
        const json = options.jsonKeys === undefined
            ? existing
            : Object.fromEntries(options.jsonKeys.filter(key => Object.hasOwn(existing, key)).map(key => [key, existing[key]]));
        const php = directories.has(locale) ? parseLangFiles(path.join(langPath, locale), new Set<string>(), groups) : {};
        // A generated types directory is not a locale catalog. Explicit JSON
        // files (including empty ones) and selected PHP groups define locales.
        if (fs.existsSync(jsonFile) || Object.keys(php).length > 0) catalogLanguages.push(locale);
        for (const [key, value] of Object.entries({ ...json, ...php })) addStringKeys(value, key, keys);
    }

    const declaration = '// Generated by @mcmuffindk/laravel-localeinator. Do not edit.\n' +
        '// This catalog snapshot cannot validate unknown, dynamically loaded locale keys.\n\n' +
        typeUnion('TranslationKey', [...keys].sort()) + '\n' + typeUnion('TranslationLocale', catalogLanguages);

    // Validate every input before replacing an existing declaration. A sibling
    // temporary file also avoids truncation and following an output symlink.
    const output = path.resolve(outputFile);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const temporaryDirectory = fs.mkdtempSync(path.join(path.dirname(output), '.localeinator-types-'));
    try {
        const temporaryFile = path.join(temporaryDirectory, 'translations.d.ts');
        fs.writeFileSync(temporaryFile, declaration);
        fs.renameSync(temporaryFile, output);
    } finally {
        fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    }
    console.log('Successfully generated translation types: ' + outputFile);
};
