import type { Replacements } from '../core/types.js';
import { owns, renderTranslation } from './translationCore.js';

const pluralize = (translation: string, count: number): string => {
    const parts = translation.split('|').map(part => part.trim());
    const ordinary: string[] = [];
    const exact = /^\{(-?\d+(?:\.\d+)?)\}\s*/;
    const range = /^\[\s*(-?\d+(?:\.\d+)?|\*)\s*,\s*(-?\d+(?:\.\d+)?|\*)\s*\]\s*/;
    for (const part of parts) {
        const matchExact = part.match(exact);
        if (matchExact) {
            if (Number(matchExact[1]) === count) return part.slice(matchExact[0].length);
            continue;
        }
        const matchRange = part.match(range);
        if (matchRange) {
            const start = matchRange[1] === '*' ? -Infinity : Number(matchRange[1]);
            const end = matchRange[2] === '*' ? Infinity : Number(matchRange[2]);
            if (count >= start && count <= end) return part.slice(matchRange[0].length);
            continue;
        }
        ordinary.push(part);
    }
    if (ordinary.length) {
        return (count === 1 ? ordinary[0] : ordinary[ordinary.length - 1]) ?? '';
    }
    // split always yields a part, including for an empty translation.
    // Preserve the previous last-part fallback without exposing selector syntax.
    return (parts[parts.length - 1] ?? '').replace(exact, '').replace(range, '');
};

export const translate = (
    translations: unknown,
    fallbackTranslations: unknown,
    key: string,
    variables: Replacements = {},
    count: number | null = null,
): string => {
    if (typeof variables === 'number') {
        count = variables;
        variables = {};
    }
    return renderTranslation(translations, fallbackTranslations, key, {
        select: line => count !== null && line.includes('|') ? pluralize(line, count) : line,
        replacements: line => {
            // Existing scalar replacements remain supported, including with a count.
            if ((typeof variables === 'string' || typeof variables === 'number') && count !== null) {
                const placeholder = line.match(/:([a-zA-Z0-9_]+)/)?.[1];
                if (placeholder !== undefined) variables = { [placeholder]: variables };
            }
            return {
                pattern: /:([a-zA-Z0-9_]+)/g,
                replace: match => {
                    const placeholder = match.slice(1);
                    if (owns(variables, placeholder)) return String(variables[placeholder]);
                    if (typeof variables === 'string' || typeof variables === 'number') return String(variables);
                    if (placeholder === 'count' && count !== null) return String(count);

                    console.warn('Missing value for placeholder ":' + placeholder + '" in key "' + key + '".');
                    return match;
                },
            };
        },
    });
};
