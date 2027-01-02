<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Support\LocalizationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class LocalizationDictionaryController
{
    public function __invoke(Request $request, LocalizationService $localization): JsonResponse
    {
        // No requested locale is accepted. Cached or hostile browser state
        // cannot override the locale selected by the authenticated application.
        return response()->json($localization->dictionary($request))
            ->header('Cache-Control', 'private, no-store')
            ->header('Vary', 'Cookie, Authorization');
    }
}
