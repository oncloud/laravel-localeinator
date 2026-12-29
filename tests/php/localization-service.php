<?php

declare(strict_types=1);

// Run against real Illuminate components, installed outside this npm project:
// php tests/php/localization-service.php /path/to/laravel/vendor/autoload.php
$autoload = $argv[1] ?? getenv('LOCALEINATOR_LARAVEL_AUTOLOAD');

if (! is_string($autoload) || ! is_file($autoload)) {
    fwrite(STDERR, "Provide a Laravel/Illuminate Composer autoloader.\n");
    exit(2);
}

require $autoload;
require __DIR__.'/../../examples/laravel/app/Support/LocalizationService.php';
require __DIR__.'/../../examples/laravel/app/Http/Middleware/SetLocale.php';

use App\Support\LocalizationService;
use App\Http\Middleware\SetLocale;
use Illuminate\Cache\ArrayStore;
use Illuminate\Cache\Repository as CacheRepository;
use Illuminate\Config\Repository;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Http\Request;
use Illuminate\Session\ArraySessionHandler;
use Illuminate\Session\Store;
use Illuminate\Translation\FileLoader;
use Illuminate\Translation\Translator;
use Illuminate\Support\Facades\Facade;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

$files = new Filesystem;
$directory = sys_get_temp_dir().'/localeinator-laravel-'.bin2hex(random_bytes(8));
$files->makeDirectory($directory.'/en', 0755, true);
$files->makeDirectory($directory.'/da', 0755, true);
$files->put($directory.'/en/common.php', "<?php return ['welcome' => 'Welcome', 'fallback' => 'English only'];");
$files->put($directory.'/da/common.php', "<?php return ['welcome' => 'Velkommen'];");
$files->put($directory.'/en/private.php', "<?php throw new RuntimeException('Private group was loaded');");
$files->put($directory.'/da/private.php', "<?php throw new RuntimeException('Private group was loaded');");
$files->put($directory.'/en.json', json_encode(['Hello.world' => 'Literal English', 'secret' => 'private-json-value'], JSON_THROW_ON_ERROR));
$files->put($directory.'/da.json', json_encode(['Hello.world' => 'Dansk literal', 'secret' => 'private-json-value'], JSON_THROW_ON_ERROR));

$config = new Repository([
    'app' => ['locale' => 'en', 'fallback_locale' => 'en'],
    'localeinator' => [
        'supported_locales' => ['en', 'da'],
        'fallback_locale' => 'en',
        'public_groups' => ['common'],
        'public_json_keys' => ['Hello.world'],
        'catalog_revision' => 'release-1',
        'cache_ttl' => 3600,
        'user_locale_attribute' => 'locale',
    ],
]);
$cache = new CacheRepository(new ArrayStore);
$translator = new Translator(new FileLoader($files, $directory), 'en');
$service = new LocalizationService($config, $cache, $translator);
$checks = 0;
$check = function (bool $condition, string $message) use (&$checks): void {
    ++$checks;
    if (! $condition) {
        throw new RuntimeException($message);
    }
};
$request = function (?string $locale = 'da', ?string $userLocale = 'en', array $headers = []): Request {
    $request = Request::create('/localization?locale=untrusted', 'GET');
    $session = new Store('localeinator-test', new ArraySessionHandler(120));
    $session->start();
    if ($locale !== null) {
        $session->put('locale', $locale);
    }
    $request->setLaravelSession($session);
    $request->setUserResolver(fn () => $userLocale === null ? null : (object) ['locale' => $userLocale, 'secret' => 'private-user-value']);
    $request->headers->add($headers);
    return $request;
};

try {
    $initial = $service->payload($request());
    $check($initial['locale'] === 'da' && $initial['fallbackLocale'] === 'en', 'Session policy selects the server locale.');
    $check($initial['translations']->common['welcome'] === 'Velkommen', 'Current PHP group is loaded.');
    $check($initial['fallbackTranslations']->common['fallback'] === 'English only', 'Fallback has its own dictionary.');
    $check($initial['translations']->{'Hello.world'} === 'Dansk literal', 'Exact public JSON keys are exported.');
    $encoded = json_encode($initial, JSON_THROW_ON_ERROR);
    $check(! str_contains($encoded, 'private-json-value') && ! str_contains($encoded, 'private-user-value') && ! str_contains($encoded, 'private.php'), 'Private translations and user fields never enter the payload.');
    $check($initial['version'] !== $initial['fallbackVersion'], 'Versions are scoped to locale.');

    $headers = [
        'X-Localeinator-Locale' => 'da',
        'X-Localeinator-Version' => $initial['version'],
        'X-Localeinator-Fallback-Locale' => 'en',
        'X-Localeinator-Fallback-Version' => $initial['fallbackVersion'],
    ];
    $metadata = $service->payload($request(headers: $headers));
    $check(! array_key_exists('translations', $metadata) && ! array_key_exists('fallbackTranslations', $metadata), 'Matching locale/version pairs suppress unchanged dictionaries.');
    $check($metadata['locale'] === 'da', 'Cache headers and query strings do not choose locale.');
    $firstPage = $service->inertiaPayload($request(headers: $headers));
    $check(isset($firstPage['translations'], $firstPage['fallbackTranslations']), 'Initial HTML/SSR forces dictionaries even with copied cache headers.');
    $visitHeaders = [...$headers, 'X-Inertia' => 'true'];
    $visit = $service->inertiaPayload($request(headers: $visitHeaders));
    $check(! isset($visit['translations'], $visit['fallbackTranslations']), 'Inertia visits can reuse the known browser catalogue.');
    $wrongLocale = $headers;
    $wrongLocale['X-Localeinator-Locale'] = 'en';
    $check(array_key_exists('translations', $service->payload($request(headers: $wrongLocale))), 'A version without its matching current locale cannot suppress data.');
    $wrongFallback = $headers;
    $wrongFallback['X-Localeinator-Fallback-Locale'] = 'da';
    $check(array_key_exists('fallbackTranslations', $service->payload($request(headers: $wrongFallback))), 'Fallback cache headers are checked independently.');
    $versionsOnly = $headers;
    unset($versionsOnly['X-Localeinator-Locale'], $versionsOnly['X-Localeinator-Fallback-Locale']);
    $versionsOnlyPayload = $service->payload($request(headers: $versionsOnly));
    $check(isset($versionsOnlyPayload['translations'], $versionsOnlyPayload['fallbackTranslations']), 'Version-only headers cannot suppress either dictionary.');

    $recovery = $service->dictionary($request(headers: $headers));
    $check(isset($recovery['translations'], $recovery['fallbackTranslations']), 'The recovery endpoint forces both dictionaries despite matching headers.');
    $check($recovery['locale'] === 'da' && $recovery['version'] === $initial['version'], 'Recovery remains server-authoritative.');
    $explicitMetadata = $service->payload($request(), false);
    $check(! isset($explicitMetadata['translations']) && $explicitMetadata['version'] === $initial['version'], 'Explicit metadata remains versioned.');
    $check($service->resolveLocale($request('zz', 'da')) === 'da', 'Unsupported session locale falls back to the allowed user locale.');
    $check($service->resolveLocale($request(null, null)) === 'en', 'Anonymous requests use the configured application locale.');

    $otherUser = $service->payload($request(userLocale: 'da'));
    $check($otherUser['version'] === $initial['version'], 'Public catalog cache is independent of user identity.');
    $files->put($directory.'/da/common.php', "<?php return ['welcome' => 'Updated'];");
    $cached = $service->payload($request());
    $check($cached['translations']->common['welcome'] === 'Velkommen', 'The versioned cache holds the immutable release catalog.');
    $config->set('localeinator.catalog_revision', 'release-2');
    $updated = $service->payload($request(headers: $headers));
    $check($updated['version'] !== $initial['version'] && $updated['translations']->common['welcome'] === 'Updated', 'Changing the release revision loads new content and invalidates browser versions.');
    $config->set('localeinator.public_json_keys', []);
    $restricted = $service->payload($request());
    $check($restricted['version'] !== $updated['version'] && ! property_exists($restricted['translations'], 'Hello.world'), 'Exposure-policy changes alter the version and cache scope.');

    $config->set('localeinator.public_groups', []);
    $empty = $service->payload($request());
    $check(str_contains(json_encode($empty, JSON_THROW_ON_ERROR), '"translations":{}'), 'Empty dictionaries serialize as objects.');
    $config->set('localeinator.public_groups', ['../private']);
    try {
        $service->payload($request());
        throw new RuntimeException('Unsafe group should have been rejected.');
    } catch (LogicException $error) {
        $check(str_contains($error->getMessage(), 'Public groups'), 'Configured groups cannot traverse paths.');
    }

    $config->set('localeinator.public_groups', ['common']);
    $config->set('localeinator.catalog_revision', 'release-invalid');
    $files->put($directory.'/da/common.php', "<?php return ['unsafe' => function () {}];");
    try {
        $service->dictionary($request());
        throw new RuntimeException('Unsupported public value should have been rejected.');
    } catch (LogicException $error) {
        $check(str_contains($error->getMessage(), 'JSON-compatible'), 'Public PHP values must be JSON-compatible.');
    }

    // Exercise middleware scoping with the real facade, translator and HTTP
    // response classes. Only the application's getLocale/setLocale bridge is
    // supplied here; this fixture intentionally does not boot an HTTP kernel.
    $application = new class($translator) {
        public function __construct(private Translator $translator) {}
        public function getLocale(): string { return $this->translator->getLocale(); }
        public function setLocale(string $locale): void { $this->translator->setLocale($locale); }
    };
    Facade::setFacadeApplication(['app' => $application]);
    $translator->setLocale('en');
    $translator->setFallback('previous-fallback');
    $middleware = new SetLocale($service, $translator);
    $response = $middleware->handle($request(), function () use ($check, $translator): Response {
        $check($translator->getLocale() === 'da' && $translator->getFallback() === 'en', 'Middleware installs request locale and fallback before rendering.');
        return new Response('rendered');
    });
    $check($response->getContent() === 'rendered', 'Middleware preserves the response.');
    $check($translator->getLocale() === 'en' && $translator->getFallback() === 'previous-fallback', 'Middleware restores worker state after normal responses.');
    try {
        $middleware->handle($request(), function (): never { throw new RuntimeException('route failure'); });
    } catch (RuntimeException $error) {
        $check($error->getMessage() === 'route failure', 'Route exceptions remain visible.');
    }
    $check($translator->getLocale() === 'en' && $translator->getFallback() === 'previous-fallback', 'Middleware restores worker state after exceptions.');
    $stream = $middleware->handle($request(), fn () => new StreamedResponse(function () use ($translator): void {
        echo $translator->getLocale().':'.$translator->getFallback();
    }));
    $check($translator->getLocale() === 'en', 'Middleware restores state before a deferred stream runs.');
    ob_start();
    $stream->sendContent();
    $streamed = ob_get_clean();
    $check($streamed === 'da:en', 'A deferred stream receives its own request locale scope.');
    $check($translator->getLocale() === 'en' && $translator->getFallback() === 'previous-fallback', 'A completed stream restores worker state.');
    Facade::clearResolvedInstances();
    Facade::setFacadeApplication(null);

    echo json_encode(['checks' => $checks, 'status' => 'passed'], JSON_THROW_ON_ERROR).PHP_EOL;
} finally {
    $files->deleteDirectory($directory);
}
