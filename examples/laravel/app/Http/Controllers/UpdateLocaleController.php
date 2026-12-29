<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Support\LocalizationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\App;
use Illuminate\Validation\Rule;

final class UpdateLocaleController
{
    public function __invoke(Request $request, LocalizationService $localization): JsonResponse|RedirectResponse
    {
        $validated = $request->validate([
            'locale' => ['required', 'string', Rule::in($localization->locales())],
        ]);
        $locale = $validated['locale'];

        // Enable only after adding the configured locale column to your
        // application's Eloquent user model. Anonymous preferences use session.
        if (config('localeinator.persist_user_locale', false) && ($user = $request->user())) {
            $user->forceFill([$localization->userLocaleAttribute() => $locale])->saveOrFail();
        }

        $request->session()->put('locale', $locale);
        App::setLocale($locale);

        if ($request->expectsJson()) {
            return response()->json($localization->payload($request))
                ->header('Cache-Control', 'private, no-store')
                ->header('Vary', 'Cookie, Authorization');
        }

        // Inertia follows the redirect and receives fresh server-selected props.
        return redirect()->back(303);
    }
}
