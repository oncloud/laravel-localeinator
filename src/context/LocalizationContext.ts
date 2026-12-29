import React, { createContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ReactElement } from 'react';
import axios from 'axios';
import { createLocaleLoader } from '../helper/localeLoader.js';
import type { LocaleFailure, LocaleLoader } from '../helper/localeLoader.js';
import { translate } from '../helper/translate.js';
import type { LocalizationProviderProps, LocalizationValue, Translate, TranslationDictionary } from '../types.js';

const LocalizationContext = createContext<LocalizationValue | undefined>(undefined);
const REQUEST_TIMEOUT_MS = 10000;

const readPreferredLocale = (): string | null => {
    try {
        return typeof window === 'undefined' ? null : window.localStorage.getItem('locale');
    } catch {
        return null;
    }
};

const storePreferredLocale = (locale: string): void => {
    try {
        if (typeof window !== 'undefined') window.localStorage.setItem('locale', locale);
    } catch {
        // Storage is optional (SSR, private browsing or blocked storage).
    }
};

export const LocalizationProvider = ({
    children,
    defaultLocale = 'en',
    fallbackLocale = 'en',
}: LocalizationProviderProps): ReactElement => {
    // Match server and initial client renders; persisted preferences are read
    // only after mounting, so hydrateRoot does not encounter different markup.
    const [locale, setLocale] = useState(defaultLocale);
    const [translations, setTranslations] = useState<TranslationDictionary>({});
    const [fallbackTranslations, setFallbackTranslations] = useState<TranslationDictionary>({});
    const [loading, setLoading] = useState(true);
    const [availableLocales, setAvailableLocales] = useState<unknown[]>([]);
    const currentLocale = useRef(defaultLocale);
    const requestedLocale = useRef<string | null>(null);
    const initialized = useRef(false);
    const pendingLoad = useRef<{ locale: string; promise: Promise<void> } | null>(null);
    const loader = useRef<LocaleLoader | null>(null);
    if (!loader.current) {
        loader.current = createLocaleLoader(async (name, signal) =>
            (await axios.get<unknown>('/lang/' + encodeURIComponent(name), { signal, timeout: REQUEST_TIMEOUT_MS })).data
        );
    }
    const localeLoader = loader.current;

    const loadLocale = useCallback((newLocale: string): Promise<void> => {
        requestedLocale.current = newLocale;
        setLoading(true);
        const reportErrors = (errors: LocaleFailure[]): void => {
            for (const failure of errors) {
                console.error('Failed to load translations for locale: ' + failure.locale, failure.error);
            }
        };
        const promise = localeLoader.load(newLocale, fallbackLocale, {
            onReady: result => {
                reportErrors(result.errors);
                if (result.translations) {
                    setTranslations(result.translations);
                    setFallbackTranslations(result.fallbackTranslations);
                    setLocale(result.locale);
                    currentLocale.current = result.locale;
                    requestedLocale.current = result.locale;
                    storePreferredLocale(result.locale);
                } else {
                    // Keep the last successfully loaded dictionary and allow retrying.
                    requestedLocale.current = null;
                }
                setLoading(false);
            },
            onFallback: result => {
                reportErrors(result.errors);
                setFallbackTranslations(result.fallbackTranslations);
            },
        }).then(() => {});
        const pending = { locale: newLocale, promise };
        pendingLoad.current = pending;
        const clear = (): void => { if (pendingLoad.current === pending) pendingLoad.current = null; };
        void promise.then(clear, clear);
        return promise;
    }, [fallbackLocale, localeLoader]);

    const switchLocale = useCallback(async (newLocale: string): Promise<void> => {
        if (newLocale !== requestedLocale.current) await loadLocale(newLocale);
        else if (pendingLoad.current?.locale === newLocale) await pendingLoad.current.promise;
    }, [loadLocale]);

    const t = useCallback<Translate>((key, variables = {}, count = null) =>
        translate(translations, fallbackTranslations, key, variables, count),
    [translations, fallbackTranslations]);

    useEffect(() => {
        const preferred = initialized.current
            ? requestedLocale.current || currentLocale.current
            : readPreferredLocale() || defaultLocale;
        initialized.current = true;
        void loadLocale(preferred);
        return () => localeLoader.cancel();
    }, [loadLocale, defaultLocale, localeLoader]);

    useEffect(() => {
        const controller = new AbortController();
        const fetchAvailableLocales = async (): Promise<void> => {
            try {
                const response = await axios.get<unknown>('/lang/available-locales', { signal: controller.signal, timeout: REQUEST_TIMEOUT_MS });
                if (!controller.signal.aborted) {
                    setAvailableLocales(Array.isArray(response.data) ? response.data : []);
                }
            } catch (error) {
                if (!controller.signal.aborted) console.error('Failed to fetch available locales', error);
            }
        };
        void fetchAvailableLocales();
        return () => controller.abort();
    }, []);

    const value = useMemo<LocalizationValue>(() => ({
        locale, switchLocale, t, loading, availableLocales, fallbackLocale,
    }), [locale, switchLocale, t, loading, availableLocales, fallbackLocale]);

    return React.createElement(LocalizationContext.Provider, { value }, children);
};

export const useLocalization = (): LocalizationValue | undefined => React.useContext(LocalizationContext);
