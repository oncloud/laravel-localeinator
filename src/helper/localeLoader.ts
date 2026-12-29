import type { TranslationDictionary } from '../core/types.js';

export interface LocaleFailure {
    locale: string;
    error: unknown;
}

export interface LocaleReadyResult {
    locale: string;
    translations: TranslationDictionary;
    fallbackTranslations: TranslationDictionary;
    errors: LocaleFailure[];
}

export interface LocaleFailedResult {
    errors: LocaleFailure[];
    locale?: never;
    translations?: never;
    fallbackTranslations?: never;
}

export type LocaleLoadResult = LocaleReadyResult | LocaleFailedResult;

export interface LocaleFallbackResult {
    fallbackTranslations: TranslationDictionary;
    errors: LocaleFailure[];
}

export interface LocaleLoadCallbacks {
    onReady?: ((result: LocaleLoadResult) => void) | undefined;
    onFallback?: ((result: LocaleFallbackResult) => void) | undefined;
}

/** Both synchronous dictionaries and asynchronous responses are accepted. */
export type FetchTranslations = (locale: string, signal: AbortSignal) => unknown;

export interface LocaleLoader {
    load: (
        locale: string,
        fallbackLocale: string,
        callbacks?: LocaleLoadCallbacks,
    ) => Promise<LocaleLoadResult | null>;
    cancel: () => void;
}

type LocaleFetchResult =
    | { status: 'fulfilled'; value: TranslationDictionary }
    | { status: 'rejected'; reason: unknown };

const isTranslationDictionary = (value: unknown): value is TranslationDictionary =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

export const createLocaleLoader = (fetchTranslations: FetchTranslations): LocaleLoader => {
    let active: AbortController | null = null;

    const load = async (
        locale: string,
        fallbackLocale: string,
        { onReady = () => {}, onFallback = () => {} }: LocaleLoadCallbacks = {},
    ): Promise<LocaleLoadResult | null> => {
        active?.abort();
        const controller = new AbortController();
        active = controller;
        const isCurrent = (): boolean => !controller.signal.aborted && active === controller;

        const fetchLocale = async (name: string): Promise<LocaleFetchResult> => {
            try {
                const data = await fetchTranslations(name, controller.signal);
                if (!isTranslationDictionary(data)) {
                    throw new TypeError('Expected translations to be an object');
                }
                return { status: 'fulfilled', value: data };
            } catch (reason) {
                return { status: 'rejected', reason };
            }
        };

        // Start both requests concurrently, but do not delay an already
        // successful primary locale while waiting for the fallback dictionary.
        const primary = fetchLocale(locale);
        const fallback = locale === fallbackLocale ? primary : fetchLocale(fallbackLocale);
        const selected = await primary;
        if (!isCurrent()) return null;

        const ready = (result: LocaleLoadResult): LocaleLoadResult | null => {
            if (!isCurrent()) return null;
            onReady(result);
            return result;
        };

        if (selected.status === 'fulfilled') {
            const result = ready({
                locale,
                translations: selected.value,
                fallbackTranslations: locale === fallbackLocale ? selected.value : {},
                errors: [],
            });
            if (locale !== fallbackLocale) {
                // A stale or cancelled fallback must not overwrite the current
                // locale's fallback dictionary, even if the transport ignores cancellation.
                void fallback.then(backup => {
                    if (!isCurrent()) return;
                    onFallback({
                        fallbackTranslations: backup.status === 'fulfilled' ? backup.value : {},
                        errors: backup.status === 'rejected' ? [{ locale: fallbackLocale, error: backup.reason }] : [],
                    });
                });
            }
            return result;
        }

        // If the primary fails, the fallback becomes the actual active locale.
        const backup = await fallback;
        if (!isCurrent()) return null;
        const errors: LocaleFailure[] = [{ locale, error: selected.reason }];
        if (backup.status === 'fulfilled') {
            return ready({ locale: fallbackLocale, translations: backup.value, fallbackTranslations: {}, errors });
        }
        if (locale !== fallbackLocale) errors.push({ locale: fallbackLocale, error: backup.reason });
        return ready({ errors });
    };

    return { load, cancel: () => active?.abort() };
};
