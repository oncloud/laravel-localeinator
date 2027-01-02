/** A validated translation response. Individual values are resolved at runtime. */
export type TranslationDictionary = Record<string, unknown>;

/** Objects provide named replacements; scalar values keep the existing shorthand. */
export type Replacements = object | string | number | null;

/** A key subset is a caller-owned contract, not validation of a remote dictionary. */
export type Translate<Key extends string = string> = (
    key: Key,
    replacements?: Replacements,
    count?: number | null,
) => string;

