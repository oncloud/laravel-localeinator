export const owns = (object: unknown, key: string): object is Record<string, unknown> =>
    object !== null && typeof object === 'object' &&
    Object.prototype.hasOwnProperty.call(object, key);

/** Literal JSON keys take precedence over dotted paths, including mixed paths. */
export const resolveKey = (translations: unknown, key: string): unknown => {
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

export type TranslationSource = 'current' | 'fallback' | 'key';

export interface ResolvedTranslation {
    line: string;
    source: TranslationSource;
}

export const resolveTranslation = (
    translations: unknown,
    fallbackTranslations: unknown,
    key: string,
): ResolvedTranslation => {
    const current = resolveKey(translations, key);
    if (typeof current === 'string') return { line: current, source: 'current' };
    const fallback = resolveKey(fallbackTranslations, key);
    if (typeof fallback === 'string') return { line: fallback, source: 'fallback' };
    return { line: key, source: 'key' };
};

export interface ReplacementPolicy {
    pattern: RegExp;
    replace: (match: string) => string;
}

export interface TranslationPolicy {
    select?: ((line: string, source: TranslationSource) => string) | undefined;
    replacements: (line: string) => ReplacementPolicy | null;
}

/** One pure resolution / selection / interpolation pipeline for every adapter. */
export const renderTranslation = (
    translations: unknown,
    fallbackTranslations: unknown,
    key: string,
    policy: TranslationPolicy,
): string => {
    const resolved = resolveTranslation(translations, fallbackTranslations, key);
    const line = policy.select ? policy.select(resolved.line, resolved.source) : resolved.line;
    const replacements = policy.replacements(line);
    return replacements ? line.replace(replacements.pattern, replacements.replace) : line;
};
