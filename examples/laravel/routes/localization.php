<?php

use App\Http\Controllers\LocalizationController;
use App\Http\Controllers\LocalizationDictionaryController;
use App\Http\Controllers\UpdateLocaleController;
use Illuminate\Support\Facades\Route;

// Require this file from routes/web.php so session and CSRF middleware apply.
// SetLocale must already run after StartSession and before page/Inertia handling.
Route::get('/localization', LocalizationController::class)->name('localization.show');
Route::get('/localization/dictionary', LocalizationDictionaryController::class)->name('localization.dictionary');
Route::post('/localization/locale', UpdateLocaleController::class)
    ->middleware('throttle:60,1')
    ->block()
    ->name('localization.update');
