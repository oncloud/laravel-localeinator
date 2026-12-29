export const createLocaleLoader = (fetchTranslations) => {
    let active = null;

    const load = async (locale, fallbackLocale, { onReady = () => {}, onFallback = () => {} } = {}) => {
        active?.abort();
        const controller = new AbortController();
        active = controller;
        const isCurrent = () => !controller.signal.aborted && active === controller;

        const fetchLocale = async (name) => {
            try {
                const data = await fetchTranslations(name, controller.signal);
                if (data === null || typeof data !== 'object' || Array.isArray(data)) {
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

        const ready = result => {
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
        const errors = [{ locale, error: selected.reason }];
        if (backup.status === 'fulfilled') {
            return ready({ locale: fallbackLocale, translations: backup.value, fallbackTranslations: {}, errors });
        }
        if (locale !== fallbackLocale) errors.push({ locale: fallbackLocale, error: backup.reason });
        return ready({ errors });
    };

    return { load, cancel: () => active?.abort() };
};
