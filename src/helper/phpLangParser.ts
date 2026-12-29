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

// The parser's declarations describe a broad AST. Validate the fields used by
// this deliberately small static-expression whitelist before reading them.
const staticValue = (node: unknown): StaticValue => {
    if (!isRecord(node)) return unsupportedExpression(node);

    switch (node.kind) {
        case 'string':
            if (typeof node.value === 'string') return node.value;
            break;
        case 'boolean':
            if (typeof node.value === 'boolean') return node.value;
            break;
        case 'number': {
            if (typeof node.value !== 'string') break;
            const literal = node.value.replace(/_/g, '');
            // PHP permits a leading zero to denote octal. JavaScript Number()
            // would otherwise interpret e.g. 012 as decimal 12.
            const number = /^0[0-7]+$/.test(literal)
                ? Number.parseInt(literal, 8)
                : Number(literal);
            const integerLiteral = /^(?:0[xob][0-9a-f]+|[0-9]+)$/i.test(literal);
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
            let nextIndex = 0;
            for (const item of node.items) {
                if (!isRecord(item) || item.kind !== 'entry' || item.byRef || item.unpack) {
                    throw new Error('Unsupported PHP array entry');
                }
                let key: StaticValue = item.key === null ? nextIndex : staticValue(item.key);
                if (typeof key === 'string' && /^(?:0|-?[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key))) {
                    key = Number(key);
                }
                if (typeof key !== 'string' && (typeof key !== 'number' || !Number.isSafeInteger(key))) {
                    throw new Error('Expected a literal string or integer PHP array key');
                }
                if (typeof key === 'number') nextIndex = Math.max(nextIndex, key + 1);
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

const parseLangFiles = (langPath: string, ancestors: ReadonlySet<string> = new Set<string>()): Record<string, StaticValue> => {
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
