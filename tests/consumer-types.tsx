import { createElement, type ReactNode } from 'react';
import { LocalizationProvider, useLocalization, type Translate } from '@mcmuffindk/laravel-localeinator';
import type { LocalizationValue } from '@mcmuffindk/laravel-localeinator/index.js';
import { LocalizationProvider as DeepProvider, useLocalization as deepHook } from '@mcmuffindk/laravel-localeinator/src/context/LocalizationContext.js';
import { translate } from '@mcmuffindk/laravel-localeinator/src/helper/translate.js';
import { createLocaleLoader } from '@mcmuffindk/laravel-localeinator/src/helper/localeLoader.js';

type API = NonNullable<ReturnType<typeof useLocalization>>;
type IsAny<T> = 0 extends (1 & T) ? true : false;
const apiIsAny: IsAny<API> = false;
const translationIsAny: IsAny<ReturnType<API['t']>> = false;
void apiIsAny;
void translationIsAny;
const provider: typeof LocalizationProvider = DeepProvider;
const hook: () => LocalizationValue | undefined = deepHook;
const helperTranslation: string = translate({ hello: 'Hello' }, {}, 'hello');
const loader = createLocaleLoader((_locale, signal) => {
    const abortSignal: AbortSignal = signal;
    void abortSignal;
    return { hello: 'Hello' };
});
void provider;
void hook;
void helperTranslation;
void loader;

// @ts-expect-error Browser consumers do not acquire Node globals from declarations.
process.cwd();

export function Consumer(): ReactNode {
    const localization = useLocalization();
    // @ts-expect-error The hook preserves undefined outside its provider.
    localization.t('hello');
    if (!localization) return null;
    const locale: string = localization.locale;
    const loading: boolean = localization.loading;
    const fallback: string = localization.fallbackLocale;
    const available: readonly unknown[] = localization.availableLocales;
    const switched: Promise<void> = localization.switchLocale('da');
    void locale;
    void loading;
    void fallback;
    void available;
    void switched;

    const dynamicKey: string = String(Date.now());
    const translated: string = localization.t(dynamicKey);
    localization.t('hello', 'Ada');
    localization.t('total', 0);
    localization.t('hello', null);
    localization.t('hello', { name: 'Ada', count: 0 });
    interface Person { name: string; }
    const person: Person = { name: 'Ada' };
    localization.t('hello', person);
    localization.t('total', { name: 'Ada' }, 0);
    localization.t('total', undefined, undefined);
    // @ts-expect-error Translation keys are strings.
    localization.t(123);
    // @ts-expect-error Plural counts are numeric or nullish.
    localization.t('total', {}, 'two');
    // @ts-expect-error Locale names are strings.
    localization.switchLocale(123);
    const appTranslate: Translate<'hello' | 'cart.total'> = localization.t;
    appTranslate('hello', person);
    // @ts-expect-error Opting into an app-owned key union narrows the callable type.
    appTranslate('unknown');
    return createElement('p', null, translated);
}

export const app = createElement(LocalizationProvider, {
    defaultLocale: undefined,
    fallbackLocale: undefined,
}, createElement(Consumer));

// @ts-expect-error Locale props preserve their string contract.
createElement(LocalizationProvider, { defaultLocale: 123 });
