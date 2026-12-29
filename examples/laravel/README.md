# Laravel selects the locale

These are optional application files, not a Composer package. They provide a server-selected, versioned localization payload for any browser adapter. The service integration test runs against real Illuminate 13.49.0 components. Inertia is optional.

Copy the service, middleware, controllers and configuration into matching application directories. Require `routes/localization.php` from your application's `routes/web.php`. Laravel's container resolves the concrete service and its existing framework dependencies; no service provider is required.

## Configure public translations

Set `supported_locales`, the fallback locale, `public_groups` and `public_json_keys` explicitly. Public groups are ordinary top-level PHP group names such as `common` and `auth`; their translation arrays may contain nested keys. Namespaced groups and arbitrary filesystem paths are deliberately outside this example. Exact JSON keys are independently allowlisted and default to an empty list. A JSON key cannot hide a configured top-level PHP group: the service rejects that ambiguous configuration.

A public group should contain browser-facing text only. Keep private validation, administration, mail and tenant-specific catalogs outside it. The shared server cache contains only this reviewed public catalog; do not put user data, secrets or permission-sensitive messages in it. A tenant-specific application needs an explicitly tenant-scoped service and cache policy.

Set `LOCALEINATOR_CATALOG_REVISION` to an immutable build/release identifier and change it whenever translations change. Cache keys include locale, revision and both allowlists. The browser version also incorporates dictionary content. A cached release remains unchanged until its TTL expires or a new revision selects a new cache key. Changing either allowlist likewise changes the cache scope and version.

The server selects the first allowed locale from session, user attribute and application default. Browser storage, query parameters and cache headers do not choose it. Laravel provides request-specific locale selection and fallback configuration. [Laravel localization](https://laravel.com/php/docs/13.x/localization), [Laravel cache](https://laravel.com/php/docs/13.x/cache).

## Middleware order

Run `SetLocale` after `StartSession` and before application rendering. In the existing `bootstrap/app.php` configuration, append it to the `web` group before your existing Inertia middleware:

```php
use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\SetLocale;
use Illuminate\Foundation\Configuration\Middleware;

// Inside the existing Application::configure(...) chain:
->withMiddleware(function (Middleware $middleware): void {
    $middleware->web(append: [
        SetLocale::class,
        HandleInertiaRequests::class, // Omit without Inertia.
    ]);
})
```

Merge this order into the application's existing registration; do not register `HandleInertiaRequests` twice. `SetLocale` restores the previous locale/fallback after the response or an exception, and scopes streamed callbacks separately because they execute after middleware unwinds. This avoids locale leakage in long-lived workers. Session locale takes precedence over user preference so session-only switching works when database persistence is disabled. [Laravel middleware groups](https://laravel.com/php/docs/13.x/middleware#middleware-groups).

## Payload and cache protocol

The first request includes the current dictionary and, when different, the fallback dictionary:

```json
{
  "locale": "da",
  "fallbackLocale": "en",
  "version": "current-catalog-version",
  "fallbackVersion": "fallback-catalog-version",
  "translations": { "common": { "welcome": "Velkommen" } },
  "fallbackTranslations": { "common": { "welcome": "Welcome" } }
}
```

When the browser has those exact dictionaries, send the four headers returned by the client store's `getRequestHeaders()`:

```text
X-Localeinator-Locale: da
X-Localeinator-Version: current-catalog-version
X-Localeinator-Fallback-Locale: en
X-Localeinator-Fallback-Version: fallback-catalog-version
```

`GET /localization` returns metadata with only changed or missing dictionaries. Locale and version must both match to suppress each dictionary. The middleware uses inertiaPayload: non-Inertia HTML/SSR requests always include dictionaries, even if copied cache headers arrive, because a new request-scoped client store has no previous cache. Never trust a browser-supplied version as evidence that another session has the same selected locale.

`GET /localization/dictionary` always returns full current/fallback dictionaries, even with matching cache headers. It accepts no locale override. Use it as the client store's injected cache-miss loader. The client must reject a response whose locale or version no longer matches the metadata that triggered the load; the next server response supplies the new authoritative metadata. Empty dictionaries serialize as `{}`. When primary and fallback locales are identical, one dictionary is sufficient.

The example endpoints and Inertia middleware set `Cache-Control: private, no-store` and add `Vary: Cookie, Authorization`, preserving Inertia's existing `Vary` header. Dictionary versions optimize the application-level cache; they do not make a session-selected HTTP response suitable for public CDN caching. This protocol needs no HTTP 304 handling.

## Change locale through Laravel

POST an allowed `locale` to `/localization/locale` using the application's normal CSRF-protected `web` session. A JSON request receives the new localization payload. An Inertia/form request receives a 303 redirect and fresh page props. Session persistence works without a database change. Add the configured locale column to your Eloquent user model before enabling `persist_user_locale`.

The route uses session blocking to serialize writes for the same session and a small request throttle. Blocking requires a compatible cache driver and is unavailable with the cookie session driver; retain that requirement when adapting the route. [Laravel session blocking](https://laravel.com/php/docs/13.x/session#session-blocking), [Laravel CSRF protection](https://laravel.com/php/docs/13.x/csrf).

## Optional Inertia sharing

Merge the `localization` entry and response-header handling from the example `HandleInertiaRequests` into the existing middleware. Its `Inertia::always()` closure keeps locale/version metadata present during partial reloads. Add the client store's cache headers to subsequent requests and feed `page.props.localization` into the client adapter. Unchanged dictionaries are then omitted instead of repeated on every response. A once-only prop is unsuitable for locale authority because the server-selected locale can change between visits.

Shared props travel with page responses, so send only the reviewed public catalog needed by the browser. Partial reloads operate within the same page component and complement the version/cache-miss protocol. [Inertia shared data](https://laravel.com/inertia/docs/shared-data), [Inertia partial reloads](https://laravel.com/inertia/docs/partial-reloads).

## Generated translation keys

The default npm CLI still exports PHP into locale JSON files. Type generation is a separate mode and does not change those files:

```sh
npx laravel-localeinator lang --types resources/js/types/translations.d.ts
npx laravel-localeinator lang --types resources/js/types/translations.d.ts --groups common,auth --json-keys '[]'
npx laravel-localeinator lang --types resources/js/types/translations.d.ts --groups common --json-keys '["Hello, :name!"]'
```

The declaration exports `TranslationKey` and `TranslationLocale`. It unions string-valued keys across selected PHP catalogs and JSON files, including JSON-only locales, dotted literals, nested keys and numeric array paths. Non-string leaves are excluded. Empty directories without a selected PHP group or JSON catalog are not catalog locales. Output is deterministic and replaced only after every selected input validates.

`--groups` filters PHP groups only. All JSON keys remain included unless `--json-keys` selects a subset; `'[]'` excludes them. Lists accept comma-separated values or a JSON array, useful for exact keys containing commas. Existing merged JSON may contain generated PHP groups, so use an explicit JSON filter for a public subset.

```ts
import type { TranslationKey } from './types/translations.js';

const welcome: TranslationKey = 'common.welcome';
```

This is a build-time catalog snapshot. It does not validate unknown server dictionaries, infer placeholder names, guarantee every locale contains every key, or narrow dynamically constructed strings. Regenerate it when the public schema changes. The service allowlists control exposure; a generated type file is not a server security boundary.

## Verify the example

PHP syntax checks run with the npm tests when PHP is installed. Install the pinned components in a separate temporary directory, then pass its Composer autoloader to the real framework-component integration test:

```sh
composer require illuminate/translation:13.49.0 illuminate/cache:13.49.0 illuminate/config:13.49.0 illuminate/http:13.49.0 --no-plugins --no-scripts
php /path/to/laravel-localeinator/tests/php/localization-service.php /temporary/project/vendor/autoload.php
```

Alternatively set `LOCALEINATOR_LARAVEL_AUTOLOAD` before running npm tests. The test uses real request, session, filesystem, translator and cache implementations to verify locale authority, exposure filtering, version-pair validation, metadata-only responses and cache-miss recovery. It does not boot an application HTTP kernel. Add application feature tests for route registration, authentication, user persistence, middleware order and CSRF policy when copying the examples.
