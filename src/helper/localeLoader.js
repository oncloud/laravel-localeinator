export const createLocaleLoader = (fetchTranslations) => {
    let active = null;

    const load = async (locale, fallbackLocale) => {
        active?.abort();
        const controller = new AbortController();
        active = controller;

        const fetchLocale = async (name) => {
            const data = await fetchTranslations(name, controller.signal);
            if (data === null || typeof data !== 'object' || Array.isArray(data)) {
                throw new TypeError('Expected translations to be an object');
            }
            return data;
        };

        // A missing key needs the fallback dictionary even when the primary
        // request succeeds. One request is sufficient when both locales match.
        const primary = fetchLocale(locale);
        const fallback = locale === fallbackLocale ? primary : fetchLocale(fallbackLocale);
        const [selected, backup] = await Promise.allSettled([primary, fallback]);

        // Cancellation is advisory for the HTTP client. Check again here so
        // even a response that arrives after cancellation cannot win the race.
        if (controller.signal.aborted || active !== controller) return null;

        if (selected.status === 'fulfilled') {
            return {
                locale,
                translations: selected.value,
                fallbackTranslations: backup.status === 'fulfilled' ? backup.value : {},
                errors: backup.status === 'rejected' ? [{ locale: fallbackLocale, error: backup.reason }] : [],
            };
        }

        const errors = [{ locale, error: selected.reason }];
        if (backup.status === 'fulfilled') {
            return { locale: fallbackLocale, translations: backup.value, fallbackTranslations: {}, errors };
        }
        if (locale !== fallbackLocale) errors.push({ locale: fallbackLocale, error: backup.reason });
        return { errors };
    };

    return { load, cancel: () => active?.abort() };
};
