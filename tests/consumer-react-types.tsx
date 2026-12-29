import { createElement } from 'react';
import { LaravelLocalizationProvider, useTranslation, type LocalizationPayload } from '@mcmuffindk/laravel-localeinator/react.js';
import { createLocalizationStore } from '@mcmuffindk/laravel-localeinator/core.js';

const payload: LocalizationPayload = { locale: 'en', version: 'v1', translations: { hello: 'Hello' } };
const store = createLocalizationStore(payload);
const App = () => {
    const localization = useTranslation();
    const text: string = localization.__('hello', { name: 'Ada' });
    const count: string = localization.transChoice('items', 2);
    return createElement('p', null, text + count);
};
createElement(LaravelLocalizationProvider, { localization: payload }, createElement(App));
createElement(LaravelLocalizationProvider, { store, localization: payload }, createElement(App));
// @ts-expect-error The provider needs a payload or application-owned store.
createElement(LaravelLocalizationProvider, {});
// @ts-expect-error A server payload requires its catalogue version.
createElement(LaravelLocalizationProvider, { localization: { locale: 'en' } });
