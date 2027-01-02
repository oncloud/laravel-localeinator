# Laravel-authoritative localization across frameworks

Laravel `lang/` PHP groups and JSON files are the only translation source. The browser receives a reviewed subset and the server-selected locale/fallback. There is no separate client catalogue, locale selector policy or Inertia runtime dependency in this package.

The current official Laravel starter kits use React 19, Vue 3, Svelte 5 and Inertia 3: [starter kits](https://laravel.com/starter-kits), [shared props](https://laravel.com/inertia/docs/shared-data). Statamic is architectural inspiration here, not a dependency or a claim about a particular internal Statamic API.

## Entries and installation

Install this package and the framework your application already uses. `core.js` needs no framework; `react.js` requires React 19, `vue.js` Vue 3.3+, and `svelte.js` Svelte 5. All framework peers are optional at package level so npm does not install unrelated frameworks. The historical root import remains the React HTTP API. Explicit `.js` subpaths avoid a restrictive exports map and preserve existing deep imports.

All new adapters delegate to one framework-free store and one pure translation pipeline. Vue and Svelte are development dependencies for compiling/testing their adapters, not dependencies imposed on React/core consumers. The legacy root still honors shared Axios defaults/interceptors; the new core does not import Axios and supports native fetch through an injected loader.

## Server protocol and cache

Copy and register the [Laravel examples](../examples/laravel/README.md): service, locale middleware, controllers, routes and an Inertia sharing entry. No Composer package is added. Only explicit public groups and JSON keys are exported; never point the whitelist at groups containing secrets or user-specific values.

A full first response contains:

```ts
const localization = {
    locale: 'da', version: 'da-release-1',
    fallbackLocale: 'en', fallbackVersion: 'en-release-1',
    translations: { common: { hello: 'Hej :name' } },
    fallbackTranslations: { common: { missing: 'Fallback' } },
};
```

Subsequent responses may contain only locale/version metadata. Each store has a bounded LRU cache (four locales by default, configurable with `maxCachedLocales >= 2`), retaining only the latest known version per cached locale. The current rendered and initial hydration snapshots can also retain dictionary references. Cache entries are never global, shared across SSR requests or written to localStorage.

Payloads are immutable snapshots: replace server props and change the corresponding version when content or exposure policy changes. Do not mutate nested dictionaries after passing them to a store. This avoids cloning/freezing large catalogues or modifying Vue proxy objects. Server cache TTL and deployment revision rules are described in the PHP example; bump the revision or clear the derived cache when `lang/` changes.

Use the store's `getRequestHeaders()` when making Inertia visits. It advertises only versions actually in that store's cache, with locale/version pairs for both primary and fallback. Merge these headers with your application's existing request headers. The Laravel service verifies the pairs and never uses them to choose the user's locale. A cache miss, eviction or fresh tab recovers through the full dictionary endpoint.

```ts
import { createLocalizationStore, createFetchLocalizationLoader, type LocalizationStoreOptions } from '@mcmuffindk/laravel-localeinator/core.js';

const options: LocalizationStoreOptions = {
    load: createFetchLocalizationLoader('/localization/dictionary', { timeoutMs: 10000 }),
};
// Create inside each SSR request / browser app setup, never at module scope on SSR.
const store = createLocalizationStore(localization, options);
```

The optional `load` callback receives an AbortSignal; pass it to the transport. The optional native fetch loader checks HTTP status, validates unknown JSON and bounds the entire request/body to ten seconds by default. It settles on cancellation/timeout even if an injected transport ignores abort. For a custom transport, use `parseLocalizationPayload(unknownData)` and honor the signal. The store also checks request identity and rejects locale/version-mismatched responses, even if a transport ignores abort. Errors appear in `snapshot.error`; a retry uses `update` again. A successful primary remains usable while a missing fallback loads. Constructor/SSR rendering performs no requests or browser storage reads.

In an Inertia 3 app, merge headers with its documented `defaults.visitOptions` callback (the same option exists in each official adapter):

```ts
// Inside createInertiaApp configuration; store is scoped to this app/request.
defaults: {
    visitOptions: (_href, visit) => ({
        headers: { ...visit.headers, ...store.getRequestHeaders() },
    }),
},
```

Initialize the store from the initial page payload in your app bootstrap, before client visits can occur. Preserve your existing defaults/callback configuration. [Inertia visit defaults](https://laravel.com/inertia/docs/manual-visits#global-visit-options)

`update` accepts server state, not a client request to select a locale. Change language by posting to the supplied server controller (normal Inertia form/router POST is supported); validation, persistence and redirect happen on Laravel. Treat simultaneous language writes with your application's session locking policy. Do not optimistically write a client-chosen locale into the store before the server responds.

## React

```tsx
import { LaravelLocalizationProvider, useTranslation } from '@mcmuffindk/laravel-localeinator/react.js';

function Greeting() {
    const { __, locale, transChoice } = useTranslation();
    return <p lang={locale}>{__('common.hello', { name: 'Ada' })} {transChoice('common.items', 2)}</p>;
}

// page.props.localization is supplied by Laravel/Inertia; replacing it updates the store.
<LaravelLocalizationProvider localization={page.props.localization} options={options}>
    <Greeting />
</LaravelLocalizationProvider>
```

For cache headers or shared ownership, create the store in app setup and pass both `store={store}` and `localization={page.props.localization}`. The provider follows the payload but never disposes/cancels an injected application-owned store. Configure options at creation. Owned stores use StrictMode-safe cancellation. The first client snapshot must be created from the same complete payload used for SSR.

On a new page revision, `useTranslation()` exposes the new payload in the first child commit, including layout effects, without remounting children or losing their state. The provider derives an immutable render snapshot using supplied dictionaries or matching cached versions; this does not change the cache, abort a request or perform I/O. Only committed revisions synchronize the store and start missing dictionary loads. Each consumer uses [`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore), retaining the initial server snapshot until its own hydration completes, including delayed Suspense boundaries. Abandoned concurrent renders have no store side effects.

A cold metadata-only revision immediately exposes the target locale and loading state, with any available server-designated fallback (otherwise untranslated keys), until its dictionary arrives. An injected store remains usable for imperative updates after synchronization. Direct store reads outside this provider observe the synchronization after commit; the render snapshot is scoped to the provider. Structural custom stores also remain supported, including asynchronous publication: their `update` promise must complete after publication, and they own their request ordering/cancellation. Their hidden dictionaries cannot be inspected or merged: supply complete dictionaries for the first commit, or retain an already matching snapshot until their update publishes partial changes. Use `createLocalizationStore` for immediate reuse of warm metadata-only dictionaries and atomic partial-payload projection.

The old root `LocalizationProvider` / `useLocalization` remains available, including `/lang/*` fetching, storage preference, scalar `t` shorthand and Axios configuration. It deliberately keeps historical plural behavior. Use the new Laravel APIs for locale-specific positional plural rules; this avoids silently changing existing consumers.

## Vue 3

```ts
import { useTranslation } from '@mcmuffindk/laravel-localeinator/vue.js';

// Inside setup; page is your Inertia usePage() result.
const { snapshot, __, transChoice, store } = useTranslation(() => page.props.localization, options);
```

Use `snapshot.value.locale` in script or the automatically unwrapped snapshot in templates. A getter/ref follows server prop replacements; the composable subscribes after mount, retains the SSR snapshot and releases its owned store with the effect scope. Passing an existing store preserves application ownership. No Inertia module is imported by the adapter. [Vue composables](https://vuejs.org/guide/reusability/composables)

## Svelte 5

```svelte
<script lang="ts">
    import { useTranslation } from '@mcmuffindk/laravel-localeinator/svelte.js';
    let { localization } = $props();
    const translation = useTranslation(() => localization, options);
</script>
<p lang={$translation.locale}>{$translation.__('common.hello', { name: 'Ada' })}</p>
```

Pass your Inertia localization prop through this component prop or use a getter reading its reactive page props. The adapter exposes a readable snapshot and uses Svelte's `toStore` to track the getter on mount; server rendering makes no requests. It releases owned resources on destruction. No manual second translation store or catalogue is needed. [Svelte stores](https://svelte.dev/docs/svelte/svelte-store#toStore)

## Vanilla JavaScript and Alpine

```js
const render = () => {
    document.querySelector('#greeting').textContent = store.__('common.hello', { name: 'Ada' });
};
const unsubscribe = store.subscribe(render);
render();
// On an authoritative server response:
await store.update(parseLocalizationPayload(responseData));
// On page/application teardown:
unsubscribe();
store.dispose();
```

Blade can serialize the approved payload with `Illuminate\Support\Js::from(app(\App\Support\LocalizationService::class)->dictionary(request()))`; use Laravel's escaping helper rather than interpolating raw JSON into a script. For Alpine, register a component over the same store. Only a revision counter is reactive; translation values continue to come from the shared core:

```js
Alpine.data('localization', () => ({
    revision: 0,
    stop: null,
    init() { this.stop = store.subscribe(() => { this.revision++; }); },
    __(key, replacements) { void this.revision; return store.__(key, replacements); },
    get locale() { void this.revision; return store.getSnapshot().locale; },
    destroy() { this.stop?.(); },
}));
```

Use `x-text="__('common.hello', {name: 'Ada'})"`, not raw HTML interpolation. Blade/Livewire already use Laravel's server-side `__` / `trans_choice`; keep that path. If a Livewire island needs JavaScript translations, inject the same approved payload and call `store.update` from its server event. Do not create a parallel i18n engine.

## Laravel string semantics and limits

The new engine ports Laravel 13.49.0 MessageSelector positional rules, explicit selectors/ranges and replacement casing. Russian `one|few|many` selects one/few/many at 1/2/5; fallback text uses the locale that supplied it. `Intl.PluralRules` categories are not used as substitutes for Laravel indexes. Locale identifiers are used exactly as Laravel does (for example `en_US` and unknown `en-US` need not select the same index).

`:name`, `:Name` and `:NAME` replacements follow Laravel casing and longest literal, nonrecursive replacement. Laravel 13's non-null supplied count replacement is retained; missing/null count defaults to the numeric count. Supported replacements are serializable scalar maps, not PHP closures, stringable handlers, arrays or enums. Counts must be finite and within JavaScript's safe numeric range.

This is a string-bundle API, not a replacement for Laravel's whole PHP translator. It preserves empty strings and explicit fallback dictionaries, including JSON fallback, as the existing library requires. Native PHP JSON lookup has different empty-string/fallback corner cases. JS numeric text can differ from PHP precision/scientific notation; supply preformatted string replacements (including `count`) when the exact PHP number text matters. Namespaced package-loader APIs and array-valued PHP `__` returns are outside this frontend contract. See [Laravel localization](https://laravel.com/docs/13.x/localization), [pinned source](https://github.com/laravel/framework/tree/v13.49.0/src/Illuminate/Translation), and [third-party notices](../THIRD_PARTY_NOTICES.md).

## Opt-in generated keys

```bash
npx laravel-localeinator lang --types resources/js/types/translations.d.ts --groups common --json-keys '["Welcome, :name!"]'
```

This generates `TranslationKey` and `TranslationLocale` from the selected static PHP/JSON source snapshot without rewriting locale JSON. Align the filters with the server's public allowlists. JSON keys are independent of PHP group filtering; see CLI help for CSV/JSON-array selection. Run generation when translation sources change.

```ts
import type { TranslationKey } from './types/translations.js';
import type { LaravelTranslate } from '@mcmuffindk/laravel-localeinator/core.js';
const known: LaravelTranslate<TranslationKey> = store.__;
known('common.hello'); // Checked against the generated source snapshot.
```

The ordinary `__` still accepts dynamic strings. Generated unions prove membership in the selected source snapshot, not that unknown HTTP data contains a string at that key, every locale is complete, or placeholders match. They do not inspect application secrets or execute PHP.

## Verification

Packed tests install framework-free, React-only, Vue-only and Svelte-only consumers separately and inspect actual installed dependency trees at every depth. They verify browser graphs, SSR/hydration, server-prop locale changes, legacy root imports, CLI output and strict declaration consumers with TypeScript 5.9.3/7.1.2. PHP parity fixtures are repeatable with `scripts/verify-laravel-parity.php`; the optional Laravel integration test uses real Illuminate components, not a full app HTTP kernel. Applications must still feature-test their own routes, auth, persistence, sessions and CSRF setup.
