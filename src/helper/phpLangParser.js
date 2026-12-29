import fs from 'node:fs';
import path from 'node:path';
import Engine from 'php-parser';

const parser = new Engine({ parser: { suppressErrors: false } });

const staticValue = (node) => {
    switch (node?.kind) {
        case 'string':
        case 'boolean':
            return node.value;
        case 'number': {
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
            if (['+', '-'].includes(node.type) && node.what?.kind === 'number') {
                return node.type === '-' ? -staticValue(node.what) : staticValue(node.what);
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
            const entries = new Map();
            let nextIndex = 0;
            for (const item of node.items) {
                if (!item || item.kind !== 'entry' || item.byRef || item.unpack) {
                    throw new Error('Unsupported PHP array entry');
                }
                let key = item.key === null ? nextIndex : staticValue(item.key);
                if (typeof key === 'string' && /^(?:0|-?[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key))) {
                    key = Number(key);
                }
                if (typeof key !== 'string' && !Number.isSafeInteger(key)) {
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
    throw new Error('Unsupported PHP expression: ' + (node?.kind ?? 'unknown'));
};

const readTranslationsFromFile = (file) => {
    try {
        const ast = parser.parseCode(fs.readFileSync(file, 'utf8'));
        const statements = ast.children.filter(node => node.kind !== 'noop' && !(
            node.kind === 'declare' && node.mode === 'none' && node.children.length === 0 &&
            node.directives.length === 1 && node.directives[0].key.name === 'strict_types' &&
            node.directives[0].value.kind === 'number' && ['0', '1'].includes(node.directives[0].value.value)
        ));
        if (statements.length !== 1 || statements[0].kind !== 'return' || statements[0].expr?.kind !== 'array') {
            throw new Error('Expected a file returning a literal PHP array');
        }
        return staticValue(statements[0].expr);
    } catch (error) {
        throw new Error(file + ': ' + error.message, { cause: error });
    }
};

const entryType = (entry, file) => entry.isSymbolicLink() ? fs.statSync(file) : entry;

const parseLangFiles = (langPath, ancestors = new Set()) => {
    const realPath = fs.realpathSync(langPath);
    if (ancestors.has(realPath)) {
        throw new Error('Cyclic translation directory: ' + langPath);
    }
    const nextAncestors = new Set(ancestors).add(realPath);
    const translations = new Map();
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

const readExistingJson = (file) => {
    if (!fs.existsSync(file)) return {};
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(file + ': Expected a JSON object');
    }
    return data;
};

export const main = (langPath = 'lang') => {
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
