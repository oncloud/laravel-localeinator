<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\LocalizationService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\App;
use Illuminate\Translation\Translator;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class SetLocale
{
    public function __construct(
        private readonly LocalizationService $localization,
        private readonly Translator $translator,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        // Runs after StartSession and before Inertia/page rendering on every
        // request, including requests handled by long-lived application workers.
        $locale = $this->localization->resolveLocale($request);
        $fallback = $this->localization->fallbackLocale();

        return $this->inLocale($locale, $fallback, function () use ($request, $next, $locale, $fallback): Response {
            $response = $next($request);

            // Streaming callbacks run after the middleware stack has unwound.
            if ($response instanceof StreamedResponse && ($callback = $response->getCallback()) !== null) {
                $response->setCallback(fn () => $this->inLocale($locale, $fallback, fn () => $callback()));
            }

            return $response;
        });
    }

    private function inLocale(string $locale, string $fallback, Closure $operation): mixed
    {
        $previousLocale = App::getLocale();
        $previousFallback = $this->translator->getFallback();

        try {
            App::setLocale($locale);
            $this->translator->setFallback($fallback);

            return $operation();
        } finally {
            App::setLocale($previousLocale);
            $this->translator->setFallback($previousFallback);
        }
    }
}
