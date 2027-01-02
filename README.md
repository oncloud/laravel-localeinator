
# **laravel-localeinator**

Localization using **Laravel lang files** for JavaScript, React, Vue 3 and Svelte 5. The server-authoritative APIs consume Laravel localization props. The compatible legacy React API also supports client-side locale switching, saved preferences and HTTP loading.

---

## **Features**

- **Dynamic Locale Switching**: Switch locales dynamically at runtime.
- **Persistent User Preference**: Remember the chosen locale using `localStorage`.
- **Fallback Locale Support**: Automatically load a fallback locale if a key is missing.
- **Translation Keys as Fallback**: Display the translation key if the translation does not exist.
- **Pluralization Support**: Handle plural translations seamlessly.
- **Loading State**: Display a loading state while fetching translations.
- **Available Locales**: Fetch all available locales from the server.

---

## **Installation**

Install the package plus the framework your app already uses. For the legacy React API:

```bash
npm install @mcmuffindk/laravel-localeinator react@^19 react-dom@^19
```

React APIs require React/ReactDOM 19. Framework peers are optional at package level: a core, Vue-only or Svelte-only app does not install React. Use your app's existing framework instance.

By default, this package fetches translations from a Laravel route that serves them as JSON responses. You need to set up your Laravel backend to expose the translations as JSON.

---

## Frameworks and Laravel authority

For new Laravel/Inertia applications, use the framework-independent core or a thin adapter. Laravel chooses locale and fallback from the user/session, and only approved `lang/` groups or JSON keys are shared. The browser does not maintain a second catalogue or choose an authoritative locale.

| Entry | Purpose | Framework required |
| --- | --- | --- |
| `@mcmuffindk/laravel-localeinator/core.js` | Store, version cache, subscriptions and Laravel translation | None |
| `@mcmuffindk/laravel-localeinator/react.js` | `LaravelLocalizationProvider`, `useTranslation` | React 19 |
| `@mcmuffindk/laravel-localeinator/vue.js` | Reactive `useTranslation` composable | Vue 3 |
| `@mcmuffindk/laravel-localeinator/svelte.js` | Reactive readable `useTranslation` | Svelte 5 |
| `@mcmuffindk/laravel-localeinator` | Existing HTTP-based React provider/hook | React 19 |

Every entry shares the same pure lookup/selection/interpolation pipeline. There is no mandatory Inertia or additional i18n dependency. The legacy root API keeps browser preferences, Axios configuration and historical `t` behavior; the new server-authoritative APIs use Laravel locale-specific plural rules.

See [the integration guide](docs/laravel-integration.md) and [copyable Laravel examples](examples/laravel/README.md) for all frameworks, Alpine/vanilla, selective versioned payloads, middleware/controllers and opt-in key generation. Blade and Livewire continue to use Laravel's PHP `__` / `trans_choice` directly.

## TypeScript

All entries include declarations and ready-to-run ESM JavaScript. The following example uses the legacy React API. Consumers do not need a TypeScript compiler at runtime. Dynamic translation keys remain strings; types cannot verify dictionaries fetched from Laravel.

```tsx
import { useLocalization, type Translate } from '@mcmuffindk/laravel-localeinator';

function Greeting() {
    const localization = useLocalization();
    // The existing hook returns undefined outside a provider.
    if (!localization) return null;
    return <p>{localization.t('messages.welcome', { name: 'Ada' })}</p>;
}

// An app-owned key subset restricts calls, without validating remote JSON.
type AppKey = 'messages.welcome' | 'cart.items';
type AppTranslate = Translate<AppKey>;
```

`LocalizationProviderProps`, `LocalizationValue`, `Translate`, `Replacements` and `TranslationDictionary` are exported types. Optional locale props accept explicit `undefined`. `switchLocale` returns `Promise<void>`.

`availableLocales` is `unknown[]`: the endpoint is checked as an array, while its elements remain untrusted. Narrow an element with `typeof locale === 'string'` before using it as a locale. Named replacement objects can contain arbitrary values, which are stringified as before. A numeric second argument to `t` is the count and takes precedence over a third count argument.

---

## **Laravel Backend Setup**

### **Expose all available languages**
```php
Route::get('/lang/available-locales', function () {
    $langPath = base_path('lang');

    $locales = collect(File::directories($langPath))
        ->map(fn($dir) => basename($dir))
        ->reject(fn($locale) => $locale === 'vendor');

    return response()->json($locales->values());
});
```

### **Expose Lang Files as JSON**:

Add the following routes to `routes/web.php` to serve translations:

#### **Option 1: Serve translations from JSON files**
```php
Route::get('/lang/{locale}', function ($locale) {
    $path = base_path("lang/$locale.json");
    
    if (!File::exists($path)) {
        abort(404);
    }
    
    return response()->file($path);
})->where('locale', '[A-Za-z0-9_-]+');
```

#### **Option 2: Serve translations directly from php files**
```php
Route::get('/lang/{locale}', function ($locale) {
    $langPath = base_path("lang/$locale");

    if (!File::exists($langPath)) {
        abort(404, "Locale not found");
    }

    $translations = collect(File::allFiles($langPath))
        ->filter(fn($file) => $file->getExtension() === 'php')
        ->reduce(function ($carry, $file) {
        $relativePath = trim($file->getRelativePath(), '/');
        $filename = pathinfo($file->getFilename(), PATHINFO_FILENAME);

        $nestedKeys = array_filter(explode('/', $relativePath));
        $nestedKeys[] = $filename;

        $data = include $file->getPathname();

        $pointer = &$carry;
        foreach ($nestedKeys as $key) {
            if (!isset($pointer[$key])) {
                $pointer[$key] = [];
            }
            $pointer = &$pointer[$key];
        }
        $pointer = $data;

        return $carry;
    }, []);

    return response()->json($translations);
})->where('locale', '[A-Za-z0-9_-]+');
```

### Export PHP translations as JSON

Run the following command from the Laravel application root (or pass the path to your lang directory):

```bash
npx laravel-localeinator
npx laravel-localeinator resources/lang
```

The exporter reads static PHP arrays, including nested groups and symlinked translation files or directories, and regenerates PHP-backed group keys in each locale JSON file. Existing unrelated JSON-only keys are preserved. A PHP group with the same top-level key takes precedence. Remove obsolete generated groups manually if the source PHP file is deleted. Dynamic PHP expressions are not executed; malformed inputs and cyclic directory links are rejected before any locale files are written. Numeric spelling is validated before conversion, and negative array append indexes follow PHP 8.3+ semantics.

---

## **Usage**

### **1. Wrap Your Application with `LocalizationProvider`**

Wrap your root component with the `LocalizationProvider` and set the `defaultLocale` and `fallbackLocale`:

```jsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import { LocalizationProvider } from '@mcmuffindk/laravel-localeinator';
import App from './App';

createRoot(document.getElementById('root')).render(
    <LocalizationProvider defaultLocale="en" fallbackLocale="en">
        <App />
    </LocalizationProvider>
);
```

---

### **2. Use the `useLocalization` Hook**

Access localization features using the `useLocalization` hook in your components:

```jsx
import React from 'react';
import { useLocalization } from '@mcmuffindk/laravel-localeinator';

const MyComponent = () => {
    const { t, switchLocale, locale, loading, availableLocales } = useLocalization();

    if (loading) return <p>Loading translations...</p>;

    return (
        <div>
            <h1>{t('welcome_message', { name: 'John' })}</h1>
            <p>Current Locale: {locale}</p>

            <h3>Switch Locale:</h3>
            <button onClick={() => switchLocale('fr')}>French</button>
            <button onClick={() => switchLocale('es')}>Spanish</button>

            <h3>Available Locales:</h3>
            <ul>
                {availableLocales.map((loc) => (
                    <li key={loc}>{loc}</li>
                ))}
            </ul>
        </div>
    );
};

export default MyComponent;
```

---

## **API Reference**

### **LocalizationProvider**

Wrap your application in the `LocalizationProvider`.

| Prop              | Type     | Description                                         |
|-------------------|----------|-----------------------------------------------------|
| `defaultLocale`   | `string` | The default locale (e.g., `'en'`).                  |
| `fallbackLocale`  | `string` | The fallback locale when keys are missing.         |

---

### **useLocalization Hook**

Use the `useLocalization` hook to access localization features.

| Property                          | Type        | Description                                           |
|-----------------------------------|-------------|-------------------------------------------------------|
| `t(key, <replacements>, <count>)` | `function` | Translate a key. Supports pluralization and placeholders. |
| `switchLocale(newLocale)`         | `function` | Switch to a new locale.                   |
| `locale`                          | `string`    | The currently active locale.                         |
| `loading`                         | `boolean`   | Indicates whether translations are being loaded.     |
| `availableLocales`                | `array`     | List of all available locales fetched from the server.|

---

### **t Function**

The `t` function supports:

**Simple Translations**:

```jsx
t('welcome_message', 'John'); // Output: "Welcome, John!"
t('welcome_message', { name: 'John' }); // Output: "Welcome, John!"
```

**Simple Pluralization**:

```jsx
t('item_count', 1);  // Output: "There is one item."
t('item_count', 5);  // Output: "There are 5 items."
```

**Complex Pluralization**:

```jsx
people_count = "{0} There are no people.|{1} There is one person.|[2,*] There are :count people."

t('people_count', 0);  // Output: "There are no people."
t('people_count', 1);  // Output: "There is one person."
t('people_count', 5);  // Output: "There are 5 people."
```

**Fallback for Missing Keys**:

If a key is not found in the current locale, the fallback locale is checked first. If neither locale contains a string translation for the key, the key itself is returned. An explicitly empty string remains empty. Both nested PHP keys (such as `messages.welcome`) and literal JSON keys containing dots are supported:

```jsx
t('nonexistent_key'); // Output: "nonexistent_key"
```

---

## **Loading State**

The initial render (including SSR) uses the default locale and shows a loading state. The saved browser preference is read after mounting; blocked or unavailable storage does not prevent localization. Rapid changes apply only the most recently requested locale. Successful primary translations are displayed without waiting for the fallback request; missing keys are updated when the fallback arrives. Requests time out after 10 seconds. You can display a loading indicator while translations are being fetched:

```jsx
if (loading) {
    return <p>Loading translations...</p>;
}
```

---

## **Available Locales**

The available locales can be fetched and displayed using the `availableLocales` property:

```jsx
<ul>
    {availableLocales.map((loc) => (
        <li key={loc}>{loc}</li>
    ))}
</ul>
```

---

## **License**

This package is licensed under the [GNU GPLv3 License](LICENSE).

---

## **Contributing**

Contributions are welcome! If you find a bug or have a suggestion for improvement, please submit an issue or pull request.

## Development

Use the committed Yarn 1 lockfile. Build before running tests when installation scripts are disabled:

```bash
yarn install --frozen-lockfile --ignore-scripts
yarn typecheck
yarn build
yarn test
yarn test:consumers
```

`prepare` builds local/Git installations and normal npm tarballs. Published tarballs contain JavaScript and declarations and work with installation scripts disabled. The consumer check installs a real tarball outside this repository, tests SSR, browser bundling, the installed CLI and strict declaration consumers. Its temporary esbuild installation is only a compatibility test tool; the library build uses TypeScript directly.

The runtime and CLI are tested on Node 22, 24 and 26; declarations are checked with TypeScript 5.9.3 and 7.1.2 in both NodeNext and bundler resolution modes. Existing deep import paths are retained. The npm package remains ESM.
