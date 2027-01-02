<?php

return [
    'supported_locales' => ['en', 'da'],
    'fallback_locale' => env('APP_FALLBACK_LOCALE', 'en'),

    // Export only reviewed browser-facing groups and exact JSON keys. Missing
    // groups are empty; unrelated validation/admin/mail catalogs stay private.
    'public_groups' => ['common'],
    'public_json_keys' => [],

    // Use an immutable release/build identifier. Change it whenever translations
    // or exposure policy change; old versions then expire naturally from cache.
    'catalog_revision' => env('LOCALEINATOR_CATALOG_REVISION', '1'),
    'cache_ttl' => 3600,

    // Session preferences work without a schema change. Opt into persistence
    // only when the Eloquent user model has this writable locale column.
    'persist_user_locale' => false,
    'user_locale_attribute' => 'locale',
];
