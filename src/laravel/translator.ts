import { owns, renderTranslation } from '../helper/translationCore.js';
import type { ReplacementPolicy } from '../helper/translationCore.js';
import { getLaravelPluralIndex } from './pluralRules.js';

/** Serializable replacements; PHP closures, enums and stringable handlers are excluded. */
export type LaravelReplacement = string | number | boolean | null;
export type LaravelReplacements = Readonly<Record<string, LaravelReplacement>>;
/** A caller-owned key subset; remote dictionaries still require runtime lookup. */
export type LaravelTranslate<Key extends string = string> = (
    key: Key,
    replacements?: LaravelReplacements,
) => string;
export type LaravelChoice<Key extends string = string> = (
    key: Key,
    count: number,
    replacements?: LaravelReplacements,
) => string;

const validateReplacements = (replacements: LaravelReplacements): void => {
    if (replacements === null || typeof replacements !== 'object' || Array.isArray(replacements)) {
        throw new TypeError('Expected a Laravel replacement object');
    }
    for (const value of Object.values(replacements)) {
        if (value !== null && typeof value !== 'string' && typeof value !== 'boolean' &&
            (typeof value !== 'number' || !Number.isFinite(value))) {
            throw new TypeError('Expected string, finite number, boolean or null Laravel replacements');
        }
    }
};

const replacementString = (value: LaravelReplacement): string =>
    value === null || value === false ? '' : value === true ? '1' : String(value);

// PHP 8.4 mb_ucfirst uses Unicode title case, which differs from upper case
// for digraphs, Greek iota subscripts, Georgian and expanding ligatures.
const titleDigraphs = new Map([
    ['Ǆ', 'ǅ'], ['Ǉ', 'ǈ'], ['Ǌ', 'ǋ'], ['Ǳ', 'ǲ'],
]);
const titleGreek = new Map([
    ['ᾲ', 'Ὰͅ'], ['ᾳ', 'ᾼ'], ['ᾴ', 'Άͅ'], ['ᾷ', 'ᾼ͂'], ['ᾼ', 'ᾼ'],
    ['ῂ', 'Ὴͅ'], ['ῃ', 'ῌ'], ['ῄ', 'Ήͅ'], ['ῇ', 'ῌ͂'], ['ῌ', 'ῌ'],
    ['ῲ', 'Ὼͅ'], ['ῳ', 'ῼ'], ['ῴ', 'Ώͅ'], ['ῷ', 'ῼ͂'], ['ῼ', 'ῼ'],
]);

const upperFirst = (value: string): string => {
    const first = value.match(/^./su)?.[0];
    if (first === undefined) return value;
    const code = first.codePointAt(0) ?? 0;
    let title: string;
    if (code >= 0x10d0 && code <= 0x10ff) {
        title = first;
    } else if (code >= 0x1f80 && code <= 0x1faf) {
        title = String.fromCodePoint(code % 16 < 8 ? code + 8 : code);
    } else if (titleGreek.has(first)) {
        title = titleGreek.get(first) ?? first;
    } else {
        const upper = first.toUpperCase();
        const leading = upper.match(/^./su)?.[0] ?? '';
        title = titleDigraphs.get(upper) ?? leading + upper.slice(leading.length).toLowerCase();
    }
    return title + value.slice(first.length);
};

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const replacementPolicy = (replacements: LaravelReplacements): ReplacementPolicy | null => {
    const tokens = new Map<string, string>();
    for (const [key, value] of Object.entries(replacements)) {
        const string = replacementString(value);
        // Preserve Laravel's assignment order when callers supply colliding keys.
        tokens.set(':' + upperFirst(key), upperFirst(string));
        tokens.set(':' + key.toUpperCase(), string.toUpperCase());
        tokens.set(':' + key, string);
    }
    if (tokens.size === 0) return null;
    // PHP strtr replaces the longest literal key first, once, without recursively
    // interpreting replacement text or requiring a placeholder word boundary.
    const alternatives = [...tokens.keys()].sort((a, b) => b.length - a.length).map(escapeRegex);
    return {
        pattern: new RegExp(alternatives.join('|'), 'gu'),
        replace: match => tokens.get(match) ?? match,
    };
};

// Upstream PCRE does not use Unicode mode: its selector whitespace is ASCII.
const condition = /^[ \t\r\n\v\f]*[\{\[][ \t\r\n\v\f]*([-?\d|*,.*]*)[ \t\r\n\v\f]*[\}\]](.*)/s;
const conditionPrefix = /^[ \t\r\n\v\f]*[\{\[][ \t\r\n\v\f]*[-?\d|*,.*]*[ \t\r\n\v\f]*[\}\]]/;
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const phpTrim = (value: string): string => value.replace(/^[ \n\r\t\v\0]+|[ \n\r\t\v\0]+$/g, '');

const atLeast = (number: number, bound: string): boolean =>
    numeric.test(bound) ? number >= Number(bound) : String(number) >= bound;
const atMost = (number: number, bound: string): boolean =>
    numeric.test(bound) ? number <= Number(bound) : String(number) <= bound;

/** MessageSelector::choose from Laravel v13.49.0, including its whitespace rules. */
const selectChoice = (line: string, count: number, locale: string): string => {
    const segments = line.split('|');
    for (const part of segments) {
        const match = part.match(condition);
        const selector = match?.[1];
        const value = match?.[2];
        if (selector === undefined || value === undefined) continue;
        if (selector.includes(',')) {
            const comma = selector.indexOf(',');
            const from = selector.slice(0, comma);
            const to = selector.slice(comma + 1);
            if (to === '*' && atLeast(count, from) ||
                from === '*' && atMost(count, to) ||
                atLeast(count, from) && atMost(count, to)) {
                return phpTrim(value);
            }
        }
        if (numeric.test(selector) && Number(selector) === count) return phpTrim(value);
    }
    const stripped = segments.map(part => part.replace(conditionPrefix, ''));
    return stripped[getLaravelPluralIndex(locale, count)] ?? stripped[0] ?? '';
};

/**
 * Laravel-style __ for merged, string-valued translation bundles. Literal JSON
 * keys, nested PHP groups, fallback dictionaries and empty strings are supported.
 */
export const translateLaravel = (
    translations: unknown,
    fallbackTranslations: unknown,
    key: string,
    replacements: LaravelReplacements = {},
): string => {
    validateReplacements(replacements);
    return renderTranslation(translations, fallbackTranslations, key, {
        replacements: () => replacementPolicy(replacements),
    });
};

/** Laravel-style trans_choice; the dictionary that supplies the key supplies its locale rules. */
export const chooseLaravel = (
    translations: unknown,
    fallbackTranslations: unknown,
    key: string,
    count: number,
    replacements: LaravelReplacements = {},
    locale: string = 'en',
    fallbackLocale: string = locale,
): string => {
    if (!Number.isFinite(count) || Math.abs(count) > Number.MAX_SAFE_INTEGER) {
        throw new RangeError('Expected a finite Laravel plural count within the safe numeric range');
    }
    validateReplacements(replacements);
    const suppliedCount = owns(replacements, 'count') ? replacements.count : undefined;
    // Laravel 13.49 uses ??=; an explicitly supplied non-null count is retained.
    const variables: LaravelReplacements = { ...replacements, count: suppliedCount ?? count };
    return renderTranslation(translations, fallbackTranslations, key, {
        select: (line, source) => selectChoice(line, count, source === 'current' ? locale : fallbackLocale),
        replacements: () => replacementPolicy(variables),
    });
};
