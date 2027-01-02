<?php

// Optional maintainer check; normal npm installation and tests do not need PHP.
// Install illuminate/translation v13.49.0 in a separate Composer project, then:
// php scripts/verify-laravel-parity.php /path/to/vendor/autoload.php

$autoload = $argv[1] ?? getenv('LARAVEL_PARITY_AUTOLOAD');
if (! is_string($autoload) || ! is_file($autoload)) {
    fwrite(STDERR, "Pass the autoloader of an isolated illuminate/translation v13.49.0 installation.\n");
    exit(1);
}
require $autoload;

use Composer\InstalledVersions;
use Illuminate\Translation\ArrayLoader;
use Illuminate\Translation\MessageSelector;
use Illuminate\Translation\Translator;

$fixtures = json_decode(file_get_contents(__DIR__.'/../tests/fixtures/laravel-translation.json'), true, flags: JSON_THROW_ON_ERROR);
$version = InstalledVersions::getPrettyVersion('illuminate/translation');
if (ltrim($version ?? '', 'v') !== ltrim($fixtures['upstream']['version'], 'v')) {
    throw new RuntimeException('Expected illuminate/translation '.$fixtures['upstream']['version'].', got '.($version ?? 'unknown'));
}

$checks = 0;
$equal = function (mixed $actual, mixed $expected, string $label) use (&$checks): void {
    if ($actual !== $expected) {
        throw new RuntimeException($label.': '.json_encode(['expected' => $expected, 'actual' => $actual], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
    }
    $checks++;
};

$selector = new MessageSelector();
foreach ($fixtures['pluralIndexes'] as $locale => $indexes) {
    foreach ($fixtures['counts'] as $index => $count) {
        $equal($selector->getPluralIndex($locale, $count), $indexes[$index], 'Plural '.$locale.':'.$count);
    }
}
foreach ($fixtures['choices'] as [$line, $count, $locale, $expected]) {
    $equal($selector->choose($line, $count, $locale), $expected, 'Choice '.$locale.':'.$count);
}

$makeTranslator = function (string $line): Translator {
    $loader = new ArrayLoader();
    $loader->addMessages('en', 'messages', ['line' => $line]);
    $translator = new Translator($loader, 'en');
    $translator->setFallback('en');
    return $translator;
};
foreach ($fixtures['replacements'] as [$line, $replace, $expected]) {
    $equal($makeTranslator($line)->get('messages.line', $replace), $expected, 'Replacements '.$line);
}
foreach ($fixtures['choiceReplacements'] as [$replace, $expected]) {
    $equal($makeTranslator('one|:count apples')->choice('messages.line', 3, $replace), $expected, 'Choice count replacement');
}

$loader = new ArrayLoader();
$loader->addMessages('en', '*', ['messages.welcome' => 'Literal :Name', 'JSON empty' => '']);
$loader->addMessages('en', 'messages', ['welcome' => 'Nested', 'empty' => '']);
$loader->addMessages('ru', 'messages', ['apples' => 'one|few|many']);
$loader->addMessages('ru', '*', ['JSON fallback' => 'Fallback JSON']);
$translator = new Translator($loader, 'en');
$translator->setFallback('ru');
$equal($translator->get('messages.welcome', ['name' => 'Ada']), 'Literal Ada', 'Literal JSON precedence');
$equal($translator->get('messages.empty'), '', 'Empty PHP translation');
$equal($translator->choice('messages.apples', 5), 'many', 'Fallback locale plural grammar');

// Record intentional scope differences: merged bundles retain empty strings
// and fallback JSON values; numeric text follows JavaScript rather than php.ini.
echo json_encode([
    'package' => 'illuminate/translation',
    'version' => $version,
    'reference' => InstalledVersions::getReference('illuminate/translation'),
    'php' => PHP_VERSION,
    'checks' => $checks,
    'scopeObservations' => [
        'nativeJsonEmpty' => $translator->get('JSON empty'),
        'nativeJsonFallback' => $translator->get('JSON fallback'),
        'phpSmallNumber' => $makeTranslator(':number')->get('messages.line', ['number' => 1e-7]),
        'phpPrecision' => ini_get('precision'),
    ],
], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n";
