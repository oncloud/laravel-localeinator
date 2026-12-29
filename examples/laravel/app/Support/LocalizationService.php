<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Contracts\Cache\Repository as CacheRepository;
use Illuminate\Contracts\Config\Repository;
use Illuminate\Http\Request;
use Illuminate\Translation\Translator;
use LogicException;

/** Copy into the application; this example is not a Composer package. */
final class LocalizationService
{
    public function __construct(
        private readonly Repository $config,
        private readonly CacheRepository $cache,
        private readonly Translator $translator,
    ) {}

    /** @return list<string> */
    public function locales(): array
    {
        $locales = $this->configuredList('supported_locales');

        if ($locales === []) {
            throw new LogicException('localeinator.supported_locales must not be empty.');
        }

        foreach ($locales as $locale) {
            if (! preg_match('/\A[A-Za-z0-9][A-Za-z0-9_-]*\z/', $locale)) {
                throw new LogicException('Invalid configured localization locale.');
            }
        }

        return $locales;
    }

    public function fallbackLocale(): string
    {
        $fallback = $this->config->get('localeinator.fallback_locale', $this->config->get('app.fallback_locale', 'en'));

        if (! is_string($fallback) || ! in_array($fallback, $this->locales(), true)) {
            throw new LogicException('The fallback locale must be in localeinator.supported_locales.');
        }

        return $fallback;
    }

    public function resolveLocale(Request $request): string
    {
        $attribute = $this->userLocaleAttribute();
        $candidates = [
            $request->hasSession() ? $request->session()->get('locale') : null,
            data_get($request->user(), $attribute),
            $this->config->get('app.locale', 'en'),
        ];
        $locales = $this->locales();

        foreach ($candidates as $candidate) {
            if (is_string($candidate) && in_array($candidate, $locales, true)) {
                return $candidate;
            }
        }

        return $locales[0];
    }

    public function userLocaleAttribute(): string
    {
        $attribute = $this->config->get('localeinator.user_locale_attribute', 'locale');

        if (! is_string($attribute) || ! preg_match('/\A[A-Za-z_][A-Za-z0-9_]*\z/', $attribute)) {
            throw new LogicException('Invalid configured user locale attribute.');
        }

        return $attribute;
    }

    /**
     * The browser may report its cached locale/version pairs. They never select
     * a locale: user/session/application policy remains authoritative.
     *
     * @return array<string, mixed>
     */
    public function payload(Request $request, bool $withTranslations = true): array
    {
        return $this->buildPayload($request, $withTranslations, false);
    }

    /** Initial HTML/SSR always needs a complete request-local snapshot. */
    public function inertiaPayload(Request $request): array
    {
        return $request->header('X-Inertia') === 'true'
            ? $this->payload($request)
            : $this->dictionary($request);
    }

    /** A cache miss must recover even if the request contains stale headers. */
    public function dictionary(Request $request): array
    {
        return $this->buildPayload($request, true, true);
    }

    private function buildPayload(Request $request, bool $withTranslations, bool $force): array
    {
        $locale = $this->resolveLocale($request);
        $fallbackLocale = $this->fallbackLocale();
        $catalog = $this->catalog($locale);
        $fallback = $fallbackLocale === $locale ? $catalog : $this->catalog($fallbackLocale);
        $payload = [
            'locale' => $locale,
            'fallbackLocale' => $fallbackLocale,
            'version' => $catalog['version'],
            'fallbackVersion' => $fallback['version'],
        ];

        if (! $withTranslations) {
            return $payload;
        }

        $hasCurrent = $request->header('X-Localeinator-Locale') === $locale &&
            $request->header('X-Localeinator-Version') === $catalog['version'];
        $hasFallback = $request->header('X-Localeinator-Fallback-Locale') === $fallbackLocale &&
            $request->header('X-Localeinator-Fallback-Version') === $fallback['version'];

        if ($force || ! $hasCurrent) {
            // Empty dictionaries must serialize to {}, not a JSON list.
            $payload['translations'] = (object) $catalog['translations'];
        }

        if ($fallbackLocale !== $locale && ($force || ! $hasFallback)) {
            $payload['fallbackTranslations'] = (object) $fallback['translations'];
        }

        return $payload;
    }

    /** @return array{version: string, translations: array<string, mixed>} */
    private function catalog(string $locale): array
    {
        $groups = $this->configuredList('public_groups');
        $jsonKeys = $this->configuredList('public_json_keys');

        foreach ($groups as $group) {
            if (! preg_match('/\A[A-Za-z0-9_-]+\z/', $group)) {
                throw new LogicException('Public groups must be explicit, unnamespaced PHP group names.');
            }
        }

        if (array_intersect($groups, $jsonKeys) !== []) {
            throw new LogicException('A public JSON key must not hide an exported PHP group.');
        }

        $revision = $this->config->get('localeinator.catalog_revision', '1');
        $ttl = $this->config->get('localeinator.cache_ttl', 3600);

        if (! is_string($revision) || $revision === '' || ! is_int($ttl) || $ttl < 1) {
            throw new LogicException('Configure a nonempty catalog revision and a positive cache TTL.');
        }

        $scope = json_encode([$revision, $locale, $groups, $jsonKeys], JSON_THROW_ON_ERROR);
        $cacheKey = 'localeinator:public:v1:'.hash('sha256', $scope);

        return $this->cache->remember($cacheKey, $ttl, function () use ($locale, $groups, $jsonKeys, $scope): array {
            $dictionary = [];
            $loader = $this->translator->getLoader();

            foreach ($groups as $group) {
                $lines = $loader->load($locale, $group, '*');
                $this->assertPublicValue($lines);

                if ($lines !== []) {
                    $dictionary[$group] = $lines;
                }
            }

            if ($jsonKeys !== []) {
                $json = $loader->load($locale, '*', '*');

                foreach ($jsonKeys as $key) {
                    if (array_key_exists($key, $json)) {
                        $this->assertPublicValue($json[$key]);
                        $dictionary[$key] = $json[$key];
                    }
                }
            }

            ksort($dictionary, SORT_STRING);
            $encoded = json_encode((object) $dictionary, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

            return [
                'version' => hash('sha256', $scope."\0".$encoded),
                'translations' => $dictionary,
            ];
        });
    }

    /** @return list<string> */
    private function configuredList(string $name): array
    {
        $values = $this->config->get('localeinator.'.$name, []);

        if (! is_array($values)) {
            throw new LogicException('localeinator.'.$name.' must be a list of strings.');
        }

        foreach ($values as $value) {
            if (! is_string($value)) {
                throw new LogicException('localeinator.'.$name.' must contain only strings.');
            }
        }

        return array_values(array_unique($values));
    }

    private function assertPublicValue(mixed $value): void
    {
        if (is_array($value)) {
            foreach ($value as $item) {
                $this->assertPublicValue($item);
            }

            return;
        }

        if ($value === null || is_string($value) || is_int($value) || is_bool($value) ||
            (is_float($value) && is_finite($value))) {
            return;
        }

        throw new LogicException('Public translations must contain only JSON-compatible data.');
    }
}
