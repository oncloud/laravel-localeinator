<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\LocalizationService;
use Closure;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Middleware;
use Symfony\Component\HttpFoundation\Response;

/** Merge this share entry into the application's existing Inertia middleware. */
class HandleInertiaRequests extends Middleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = parent::handle($request, $next);
        $response->headers->set('Cache-Control', 'private, no-store');
        // Preserve the X-Inertia Vary entry installed by the parent middleware.
        $response->setVary(['Cookie', 'Authorization'], false);

        return $response;
    }

    public function share(Request $request): array
    {
        return [
            ...parent::share($request),
            'localization' => Inertia::always(
                fn () => app(LocalizationService::class)->inertiaPayload($request),
            ),
        ];
    }
}
