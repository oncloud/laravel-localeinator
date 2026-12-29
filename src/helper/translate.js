const owns = (object, key) =>
    object !== null && typeof object === 'object' &&
    Object.prototype.hasOwnProperty.call(object, key);

const resolveKey = (translations, key) => {
    if (owns(translations, key)) return translations[key];
    let split = key.indexOf('.');
    while (split !== -1) {
        const prefix = key.slice(0, split);
        if (owns(translations, prefix)) {
            const value = resolveKey(translations[prefix], key.slice(split + 1));
            if (value !== undefined) return value;
        }
        split = key.indexOf('.', split + 1);
    }
    return undefined;
};

const pluralize = (translation, count) => {
    const parts = translation.split('|').map(part => part.trim());
    const ordinary = [];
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
        return count === 1 ? ordinary[0] : ordinary[ordinary.length - 1];
    }
    // Preserve the previous last-part fallback, without exposing selector syntax.
    return parts[parts.length - 1].replace(exact, '').replace(range, '');
};

export const translate = (translations, fallbackTranslations, key, variables = {}, count = null) => {
    const current = resolveKey(translations, key);
    const fallback = typeof current === 'string' ? undefined : resolveKey(fallbackTranslations, key);
    let translation = typeof current === 'string'
        ? current
        : typeof fallback === 'string' ? fallback : key;

    if (typeof variables === 'number') {
        count = variables;
        variables = {};
    }

    if (count !== null && translation.includes('|')) {
        translation = pluralize(translation, count);
    }

    // Existing scalar replacements remain supported, including when a count is supplied.
    if ((typeof variables === 'string' || typeof variables === 'number') && count !== null) {
        const match = translation.match(/:([a-zA-Z0-9_]+)/);
        if (match) variables = { [match[1]]: variables };
    }

    return translation.replace(/:([a-zA-Z0-9_]+)/g, (_, placeholder) => {
        if (owns(variables, placeholder)) return String(variables[placeholder]);
        if (typeof variables === 'string' || typeof variables === 'number') return String(variables);
        if (placeholder === 'count' && count !== null) return String(count);

        console.warn('Missing value for placeholder ":' + placeholder + '" in key "' + key + '".');
        return ':' + placeholder;
    });
};
