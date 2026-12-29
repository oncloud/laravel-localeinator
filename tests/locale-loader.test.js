import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocaleLoader } from '../src/helper/localeLoader.js';

const deferred = () => {
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
};

test('a late response cannot overwrite a more recent locale even if the transport ignores cancellation', async () => {
    const calls = [];
    const loader = createLocaleLoader((name, signal) => {
        const d = deferred(); calls.push({ name, signal, ...d }); return d.promise;
    });
    const first = loader.load('da', 'en');
    const backups = [];
    const second = loader.load('fr', 'en', { onFallback: result => backups.push(result) });
    assert.equal(calls.length, 4);
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(calls[1].signal.aborted, true);
    calls[2].resolve({ hi: 'Bonjour' }); calls[3].resolve({ other: 'Other' });
    const winner = await second;
    assert.equal(winner.locale, 'fr');
    assert.deepEqual(winner.translations, { hi: 'Bonjour' });
    await Promise.resolve();
    assert.deepEqual(backups[0].fallbackTranslations, { other: 'Other' });
    calls[0].resolve({ hi: 'Hej' }); calls[1].resolve({ other: 'Other' });
    assert.equal(await first, null);
});

test('same-locale request is deduplicated and invalid primary falls back', async () => {
    const called = [];
    const loader = createLocaleLoader(async name => {
        called.push(name);
        return name === 'en' ? { hi: 'Hello' } : [];
    });
    const same = await loader.load('en', 'en');
    assert.deepEqual(called, ['en']);
    assert.equal(same.locale, 'en');
    const fallback = await loader.load('da', 'en');
    assert.equal(fallback.locale, 'en');
    assert.deepEqual(fallback.translations, { hi: 'Hello' });
    assert.equal(fallback.errors.length, 1);
});

test('failed fallback leaves primary usable and total failure returns errors', async () => {
    const loader = createLocaleLoader(async name => {
        if (name !== 'da') throw new Error('offline');
        return { hi: 'Hej' };
    });
    const backups = [];
    const primary = await loader.load('da', 'en', { onFallback: result => backups.push(result) });
    assert.equal(primary.locale, 'da');
    assert.deepEqual(primary.fallbackTranslations, {});
    await Promise.resolve();
    assert.equal(backups[0].errors.length, 1);
    const failure = await loader.load('fr', 'en');
    assert.equal(failure.translations, undefined);
    assert.equal(failure.errors.length, 2);
});

test('cancel ignores requests after unmount', async () => {
    const d = deferred();
    const loader = createLocaleLoader(() => d.promise);
    const request = loader.load('en', 'en');
    loader.cancel();
    d.resolve({ hi: 'Hello' });
    assert.equal(await request, null);
});

test('successful primary does not wait for a stalled fallback and obsolete backups are ignored', async () => {
    const calls = [];
    const backups = [];
    const ready = [];
    const loader = createLocaleLoader((name, signal) => {
        const d = deferred(); calls.push({ name, signal, ...d }); return d.promise;
    });
    const first = loader.load('da', 'en', { onReady: result => ready.push(result), onFallback: result => backups.push(result) });
    calls[0].resolve({ hi: 'Hej' });
    assert.equal((await first).locale, 'da');
    assert.equal(ready.length, 1);
    assert.deepEqual(backups, []);
    const second = loader.load('fr', 'en', { onReady: result => ready.push(result), onFallback: result => backups.push(result) });
    calls[2].resolve({ hi: 'Bonjour' });
    assert.equal((await second).locale, 'fr');
    calls[1].resolve({ late: 'Obsolete' });
    calls[3].resolve({ fallback: 'Current' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(backups.length, 1);
    assert.deepEqual(backups[0].fallbackTranslations, { fallback: 'Current' });
});
