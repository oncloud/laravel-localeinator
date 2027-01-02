import type { ReactNode } from 'react';
import type { Translate } from './core/types.js';
export type { TranslationDictionary, Replacements, Translate } from './core/types.js';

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
