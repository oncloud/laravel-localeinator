<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Support\LocalizationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class LocalizationController
{
    public function __invoke(Request $request, LocalizationService $localization): JsonResponse
    {
        return response()->json($localization->payload($request))
            ->header('Cache-Control', 'private, no-store')
            ->header('Vary', 'Cookie, Authorization');
    }
}
