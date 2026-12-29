import type { ReactNode } from 'react';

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

export interface LocalizationProviderProps {
    children?: ReactNode;
    defaultLocale?: string | undefined;
    fallbackLocale?: string | undefined;
}

export interface LocalizationValue {
    locale: string;
    switchLocale: (locale: string) => Promise<void>;
    t: Translate;
    loading: boolean;
    /** The endpoint is validated as an array; its elements remain untrusted. */
    availableLocales: unknown[];
    fallbackLocale: string;
}
