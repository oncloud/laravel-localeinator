import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalizationStore, parseLocalizationPayload } from '../core.js';

const payload = (locale = 'en', version = 'v1', translations = { hello: 'Hello' }) => ({ locale, version, translations });
const deferred = () => { let resolve, reject; const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };

test('core construction is request-local, synchronous and performs no loading', async () => {
    let loads = 0;
    const first = createLocalizationStore(payload(), { load: async () => { loads++; return payload(); } });
    const other = createLocalizationStore(payload('da', 'v1', { hello: 'Hej' }));
    assert.equal(first.__('hello'), 'Hello');
    assert.equal(other.__('hello'), 'Hej');
    assert.equal(loads, 0);
    assert.strictEqual(first.getSnapshot(), first.getServerSnapshot());
    let changes = 0;
    const unsubscribe = first.subscribe(() => changes++);
    await first.update({ locale: 'en', version: 'v1' });
    assert.equal(changes, 0);
    assert.equal(loads, 0);
    await first.update(payload('da', 'v1', { hello: 'Hej' }));
    assert.equal(changes, 1);
    assert.equal(first.getSnapshot().locale, 'da');
    assert.equal(first.getServerSnapshot().locale, 'en');
    unsubscribe();
});

test('metadata-only responses reuse versioned dictionaries and advertise only known versions', async () => {
    const initial = { ...payload('da', 'da1', { hello: 'Hej' }), fallbackLocale: 'en', fallbackVersion: 'en1', fallbackTranslations: { missing: 'Fallback' } };
    const store = createLocalizationStore(initial);
    assert.deepEqual(store.getRequestHeaders(), {
        'X-Localeinator-Locale': 'da', 'X-Localeinator-Version': 'da1',
        'X-Localeinator-Fallback-Locale': 'en', 'X-Localeinator-Fallback-Version': 'en1',
    });
    await store.update({ locale: 'da', version: 'da1', fallbackLocale: 'en', fallbackVersion: 'en1' });
    assert.equal(store.__('hello'), 'Hej');
    assert.equal(store.__('missing'), 'Fallback');
    await store.update({ locale: 'fr', version: 'fr1' });
    assert.equal(store.__('hello'), 'hello');
    assert.deepEqual(store.getRequestHeaders(), {});
    assert.ok(store.getSnapshot().error instanceof Error);
});

test('cache-miss loading deduplicates completion and ignores aborted late locale responses', async () => {
    const calls = [];
    const store = createLocalizationStore(payload(), { load: (metadata, signal) => {
        const task = deferred(); calls.push({ metadata, signal, ...task }); return task.promise;
    } });
    const da = store.update({ locale: 'da', version: 'v1' });
    assert.strictEqual(store.update({ locale: 'da', version: 'v1' }), da);
    await Promise.resolve();
    assert.equal(calls.length, 1);
    const fr = store.update({ locale: 'fr', version: 'v2' });
    await Promise.resolve();
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(store.getSnapshot().locale, 'fr');
    assert.equal(store.__('hello'), 'hello');
    calls[1].resolve(payload('fr', 'v2', { hello: 'Bonjour' }));
    await fr;
    calls[0].resolve(payload('da', 'v1', { hello: 'Late' }));
    await da;
    assert.equal(store.__('hello'), 'Bonjour');
    assert.equal(store.getSnapshot().loading, false);
    assert.equal(store.getSnapshot().error, null);
});

test('server locale/version mismatches are rejected and failed loads can be retried', async () => {
    let calls = 0;
    const store = createLocalizationStore(payload(), { load: async meta => {
        calls++;
        return calls === 1 ? payload('fr', 'stale', { hello: 'Wrong' }) : payload(meta.locale, meta.version, { hello: 'Hej' });
    } });
    await store.update({ locale: 'da', version: 'v2' });
    assert.ok(store.getSnapshot().error instanceof Error);
    assert.equal(store.__('hello'), 'hello');
    await store.update({ locale: 'da', version: 'v2' });
    assert.equal(calls, 2);
    assert.equal(store.__('hello'), 'Hej');
    assert.equal(store.getSnapshot().error, null);
});

test('fallback updates retain ready primary translations and use independently versioned cache data', async () => {
    const request = deferred();
    const store = createLocalizationStore({ ...payload('da', 'da1', { hello: 'Hej' }), fallbackLocale: 'en', fallbackVersion: 'en1', fallbackTranslations: { missing: 'Old' } }, { load: () => request.promise });
    const loading = store.update({ locale: 'da', version: 'da1', fallbackLocale: 'en', fallbackVersion: 'en2' });
    assert.equal(store.__('hello'), 'Hej');
    assert.equal(store.getSnapshot().loading, false);
    assert.equal(store.getSnapshot().fallbackVersion, 'en2');
    assert.equal(store.getRequestHeaders()['X-Localeinator-Fallback-Version'], undefined);
    await Promise.resolve();
    request.resolve({ locale: 'da', version: 'da1', translations: { hello: 'Ignored same-version content' }, fallbackLocale: 'en', fallbackVersion: 'en2', fallbackTranslations: { missing: 'New' } });
    await loading;
    assert.equal(store.__('hello'), 'Hej');
    assert.equal(store.__('missing'), 'New');
});

test('bounded locale cache reloads evicted versions without mixing catalogues', async () => {
    let loads = 0;
    const store = createLocalizationStore(payload(), { maxCachedLocales: 2, load: async meta => { loads++; return payload(meta.locale, meta.version, { hello: 'Reloaded' }); } });
    await store.update(payload('da', 'v1', { hello: 'Hej' }));
    await store.update(payload('fr', 'v1', { hello: 'Bonjour' }));
    await store.update({ locale: 'en', version: 'v1' });
    assert.equal(loads, 1);
    assert.equal(store.__('hello'), 'Reloaded');
});

test('cancel is reusable for StrictMode while disposal stops future subscriptions/updates', async () => {
    let loads = 0;
    const store = createLocalizationStore({ locale: 'en', version: 'v1' }, { load: async () => { loads++; return payload(); } });
    const skipped = store.update({ locale: 'en', version: 'v1' });
    store.cancel();
    assert.equal(store.getSnapshot().loading, false);
    await skipped;
    assert.equal(loads, 0);
    await store.update({ locale: 'en', version: 'v1' });
    assert.equal(store.__('hello'), 'Hello');
    store.dispose();
    assert.throws(() => store.subscribe(() => {}), /disposed/);
    await assert.rejects(store.update(payload()), /disposed/);
});

test('server payload validation checks boundaries without narrowing mixed translation values', () => {
    for (const invalid of [null, {}, { locale: '', version: 'v1' }, { locale: 'en', version: 1 }, { locale: 'en', version: 'v1', translations: [] }]) {
        assert.throws(() => createLocalizationStore(invalid), TypeError);
    }
    assert.throws(() => createLocalizationStore(payload(), { maxCachedLocales: 1 }), RangeError);
    const store = createLocalizationStore(payload('en', 'v1', { hi: '', bad: null, wrong: 42, nested: ['One', 'Two'] }));
    assert.equal(store.__('hi'), '');
    assert.equal(store.__('bad'), 'bad');
    assert.equal(store.__('nested.1'), 'Two');
});

test('unknown network payloads are normalized only after runtime validation', () => {
    assert.deepEqual(parseLocalizationPayload(payload()), { ...payload(), fallbackLocale: 'en', fallbackVersion: 'v1' });
    assert.throws(() => parseLocalizationPayload({ locale: 'en', version: 'v1', translations: [] }), TypeError);
});

test('a subscriber may synchronously replace a locale without an obsolete load taking ownership', async () => {
    const calls = [];
    const store = createLocalizationStore(payload(), { load: async meta => {
        calls.push(meta.locale); return payload(meta.locale, meta.version, { hello: meta.locale });
    } });
    let redirected;
    store.subscribe(() => {
        if (store.getSnapshot().locale === 'da') redirected = store.update({ locale: 'fr', version: 'v1' });
    });
    const first = store.update({ locale: 'da', version: 'v1' });
    await Promise.all([first, redirected]);
    assert.deepEqual(calls, ['fr']);
    assert.equal(store.__('hello'), 'fr');
    assert.equal(store.getSnapshot().error, null);
});

test('a synchronous abort listener may publish a newer authoritative locale', async () => {
    let redirected;
    const store = createLocalizationStore(payload(), { load: async (meta, signal) => {
        if (meta.locale === 'da') {
            signal.addEventListener('abort', () => { redirected = store.update({ locale: 'fr', version: 'v1' }); }, { once: true });
            return new Promise(() => {});
        }
        return payload(meta.locale, meta.version, { hello: meta.locale });
    } });
    void store.update({ locale: 'da', version: 'v1' });
    await Promise.resolve();
    const superseded = store.update({ locale: 'de', version: 'v1' });
    await Promise.all([superseded, redirected]);
    assert.equal(store.getSnapshot().locale, 'fr');
    assert.equal(store.__('hello'), 'fr');
    assert.equal(store.getSnapshot().loading, false);
});

test('cache admission protects next-snapshot primary and fallback versions at the minimum limit', async () => {
    const store = createLocalizationStore({
        locale: 'da', version: 'da1', translations: { hello: 'Hej' },
        fallbackLocale: 'en', fallbackVersion: 'en1', fallbackTranslations: { missing: 'English' },
    }, { maxCachedLocales: 2 });
    await store.update({
        locale: 'da', version: 'da1',
        fallbackLocale: 'fr', fallbackVersion: 'fr1', fallbackTranslations: { missing: 'French' },
    });
    assert.equal(store.__('hello'), 'Hej');
    assert.equal(store.__('missing'), 'French');
    assert.equal(store.getSnapshot().error, null);
    assert.equal(store.getRequestHeaders()['X-Localeinator-Version'], 'da1');
    await store.update({
        locale: 'de', version: 'de1', translations: { hello: 'Hallo' },
        fallbackLocale: 'fr', fallbackVersion: 'fr1',
    });
    assert.equal(store.__('hello'), 'Hallo');
    assert.equal(store.__('missing'), 'French');
    assert.equal(store.getSnapshot().error, null);
});
