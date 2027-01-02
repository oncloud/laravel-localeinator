# TypeScript migration

The migration starts at PR #15 head `d92c3c556efec401fd8e17cbfe82682ad0b4439b`. Package name, version, runtime exports, ESM CLI and existing direct file imports remain compatible. The TypeScript implementation emits JavaScript and declarations into `dist`; compatibility re-exports all resolve to those same modules.

## Dependencies

| Dependency | Change | Reason |
| --- | --- | --- |
| axios | Kept; existing range and lock resolution unchanged | Applications can configure the shared Axios client through defaults, adapters and interceptors. |
| php-parser | Kept at the existing lock resolution | Correct PHP tokenization and AST construction are substantially more involved than evaluating the supported static expression subset. |
| react / react-dom | Existing React 19 ranges and test resolutions; peers now optional at package level | Real integration requirements; no bundled React runtime. |
| @types/react | Added type dependency | Public declarations reference ReactNode and ReactElement, so consumers must receive the declarations. Adds no executable runtime. |
| typescript | Added development dependency, 7.1.2 | Direct compiler build and strict checking; not needed by installed consumers. |
| @types/node | Added development dependency, major 22 | CLI compilation; does not appear in the root public declaration graph. |
| vue / svelte | Added development dependencies and optional framework peers | Compile and test the requested thin adapters; unrelated frameworks are never installed for consumers. |
| jsdom | Existing development dependency unchanged | Real hydration and browser lifecycle regressions. |

No new executable runtime dependency, bundler, schema validator or test framework is added. The isolated consumer test installs esbuild temporarily to verify browser compatibility and the historical `.jsx` import; esbuild is not a library or build dependency. TypeScript's native platform packages are optional development transitive dependencies.

## Why Axios remains

Native fetch supports GET, JSON, HTTP status checking, AbortController and timeouts with a small wrapper. It does not automatically preserve the existing Axios client's application configuration. A concrete comparison showed different URL resolution, headers, credentials and response data when an application configures Axios defaults and interceptors. Recreating these integrations would be more complex than keeping the existing dependency.

`tests/http-compatibility.test.js` verifies baseURL, headers, credentials, adapters, request/response interceptors, unchanged Axios error diagnostics and fallback after HTTP/timeout failures. These are adapter-level tests, not elapsed-time network tests. The hook does not expose a new error field: switchLocale still resolves to undefined and diagnostics retain the original failure object. Existing cancellation, timeout configuration, fallback and stale-response regressions are retained.

## Types and compatibility

- HTTP data, JSON input and AST values cross an unknown boundary and are narrowed before use.
- Translation dictionaries allow mixed values; only string leaves become translated text.
- useLocalization keeps returning undefined outside its provider.
- availableLocales remains unknown[] because the existing runtime validates the array, not its elements.
- Optional locale props accept explicit undefined.
- Translate<Key> can restrict an app-owned key subset; it cannot validate keys or placeholders in remote Laravel JSON.
- Loader callback payloads retain their original fields. Existing fulfilled/rejected results are typed as a discriminated union; no new runtime discriminant is introduced.
- Root imports do not import the PHP parser, Node modules or CLI declarations.

Adding precise declarations can reveal previously unchecked mistakes in TypeScript consumers. It does not change the JavaScript behavior. No exports map, CommonJS build, new engine restriction or React peer major is introduced.

## Build and verification

A shared strict configuration enables noUncheckedIndexedAccess, exactOptionalPropertyTypes, unknown catch variables, verbatimModuleSyntax and noEmitOnError. Small runtime and CLI configurations separate DOM and Node globals. Output is native ESM with explicit .js imports and an ES2022 target. JavaScript sourcemaps embed the source; declaration maps are omitted.

Build explicitly after an install with scripts disabled. The prepare lifecycle builds ordinary tarballs and local/Git installs; registry/tarball consumers receive ready-built output and do not need TypeScript. Git installs with scripts disabled require an explicit build.

CI runs frozen Yarn installation, strict checking, build and all regressions on Node 22/24/26. Node 24 additionally installs the actual tarball outside the repository, checks peer identity, SSR, browser bundling and CLI output, then compiles positive/negative consumers with TypeScript 5.9.3 and 7.1.2 under NodeNext and Bundler resolution with skipLibCheck disabled. Consumer type checks receive React types through the package's declared dependency and must not acquire Node globals.

PHP validation still completes for every locale before any output is written. JSON-only keys survive; PHP-backed groups take precedence. This preserves the existing guarantee for input failures, not a multi-file transaction guarantee for disk failures.

The existing MIT manifest versus GPLv3 LICENSE/README mismatch is only recorded; existing license files/fields are unchanged. Resolve this separately before any public release; this PR does not publish.

The later additive Laravel-authoritative core and adapters are described in [the integration guide](laravel-integration.md). Framework peers are optional at package level; the legacy React root still requires React in the consuming app. The core entry and its declaration graph import no framework. New Laravel string APIs share the legacy pure pipeline with a Laravel policy, preserving old t behavior. Native fetch is available through the new injected loader while Axios remains compatible for legacy consumers.
