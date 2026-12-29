import test from 'node:test';
import assert from 'node:assert/strict';
import { createFetchLocalizationLoader } from '../core.js';

const metadata = { locale: 'en', version: 'v1', fallbackLocale: 'en', fallbackVersion: 'v1' };
const data = { locale: 'en', version: 'v1', translations: { hello: 'Hello' } };

test('native loader is lazy, validates JSON and preserves headers/credentials without choosing a locale', async () => {
    const calls = [];
    const load = createFetchLocalizationLoader('/localization/dictionary', {
        headers: { 'X-Application': 'test' }, credentials: 'include',
        fetch: async (...args) => { calls.push(args); return new Response(JSON.stringify(data)); },
    });
    assert.equal(calls.length, 0);
    const result = await load(metadata, new AbortController().signal);
    assert.equal(result.translations.hello, 'Hello');
    assert.equal(calls[0][0], '/localization/dictionary');
    assert.equal(calls[0][1].headers.get('Accept'), 'application/json');
    assert.equal(calls[0][1].headers.get('X-Application'), 'test');
    assert.equal(calls[0][1].credentials, 'include');
});

test('native loader rejects HTTP failures, malformed JSON and invalid protocol data', async () => {
    for (const response of [new Response('{}', { status: 503 }), new Response('{bad'), new Response('[]')]) {
        const load = createFetchLocalizationLoader('/localization/dictionary', { fetch: async () => response });
        await assert.rejects(load(metadata, new AbortController().signal));
    }
});

test('native timeout settles a stalled body even when transport ignores abort', async () => {
    let signal;
    const load = createFetchLocalizationLoader('/localization/dictionary', { timeoutMs: 5, fetch: async (_url, init) => {
        signal = init.signal;
        return { ok: true, json: () => new Promise(() => {}) };
    } });
    await assert.rejects(load(metadata, new AbortController().signal), error => error.name === 'TimeoutError');
    assert.equal(signal.aborted, true);
});

test('native cancellation settles promptly and cleans up request timeout', async () => {
    const parent = new AbortController();
    let signal;
    const load = createFetchLocalizationLoader('/localization/dictionary', { fetch: (_url, init) => {
        signal = init.signal;
        return new Promise(() => {});
    } });
    const result = load(metadata, parent.signal);
    parent.abort();
    await assert.rejects(result, error => error.name === 'AbortError');
    assert.equal(signal.aborted, true);
    let calls = 0;
    const neverStarted = createFetchLocalizationLoader('/localization/dictionary', { fetch: async () => { calls++; return new Response('{}'); } });
    await assert.rejects(neverStarted(metadata, parent.signal));
    assert.equal(calls, 0);
    assert.throws(() => createFetchLocalizationLoader('/localization/dictionary', { timeoutMs: 0 }), RangeError);
});
