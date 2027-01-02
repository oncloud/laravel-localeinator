import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act, startTransition, Suspense, useLayoutEffect, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { LaravelLocalizationProvider, useTranslation } from '../react.js';
import { createLocalizationStore } from '../core.js';

const english = { locale: 'en', version: 'en-v1', translations: { hello: 'Hello' } };
const danish = { locale: 'da', version: 'da-v1', translations: { hello: 'Hej' } };

async function browser(run) {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' });
    const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root'));
    try { await run(root); }
    finally {
        await act(async () => root.unmount());
        dom.window.close();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    }
}

test('a new React page commits its authoritative translations first and preserves child state', async () => {
    await browser(async root => {
        const commits = [];
        let setCount;
        const Probe = ({ revision }) => {
            const localization = useTranslation();
            const [count, update] = useState(0);
            setCount = update;
            useLayoutEffect(() => {
                commits.push({ revision, locale: localization.locale, text: localization.__('hello'), count });
            });
            return React.createElement('p', null, localization.__('hello') + ':' + count);
        };
        const app = (localization, revision) => React.createElement(React.StrictMode, null,
            React.createElement(LaravelLocalizationProvider, { localization }, React.createElement(Probe, { revision })));
        await act(async () => root.render(app(english, 1)));
        await act(async () => setCount(7));
        await act(async () => root.render(app(danish, 2)));
        const nextPage = commits.filter(commit => commit.revision === 2);
        assert.ok(nextPage.length > 0);
        assert.deepEqual(nextPage[0], { revision: 2, locale: 'da', text: 'Hej', count: 7 });
        assert.ok(nextPage.every(commit => commit.locale === 'da' && commit.text === 'Hej' && commit.count === 7));
        assert.equal(document.querySelector('p').textContent, 'Hej:7');
        await act(async () => root.render(app({ ...danish, version: 'da-v2', translations: { hello: 'Goddag' } }, 3)));
        assert.deepEqual(commits.find(commit => commit.revision === 3), { revision: 3, locale: 'da', text: 'Goddag', count: 7 });
        assert.ok(commits.filter(commit => commit.revision === 3).every(commit => commit.text === 'Goddag' && commit.count === 7));
    });
});

test('React projects warm metadata immediately and keeps an injected store live after synchronization', async () => {
    await browser(async root => {
        let requests = 0;
        const store = createLocalizationStore(english, { load: async () => { requests++; return danish; } });
        await store.update(danish);
        await store.update(english);
        const commits = [];
        const Probe = ({ revision }) => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ revision, locale: value.locale, text: value.__('hello'), loading: value.loading }); });
            return React.createElement('p', null, value.__('hello'));
        };
        const app = (localization, revision) => React.createElement(LaravelLocalizationProvider,
            { store, localization }, React.createElement(Probe, { revision }));
        await act(async () => root.render(app(english, 1)));
        await act(async () => root.render(app({ locale: 'da', version: 'da-v1' }, 2)));
        assert.deepEqual(commits.find(commit => commit.revision === 2), { revision: 2, locale: 'da', text: 'Hej', loading: false });
        assert.equal(requests, 0);
        // A synchronized optional prop must not permanently mask imperative updates.
        await act(async () => store.update({ locale: 'fr', version: 'fr-v1', translations: { hello: 'Bonjour' } }));
        assert.equal(document.querySelector('p').textContent, 'Bonjour');
        assert.equal(commits.at(-1).locale, 'fr');
        // The provider never takes ownership of an injected store.
        await act(async () => root.render(null));
        await store.update(english);
        assert.equal(store.getSnapshot().__('hello'), 'Hello');
        store.dispose();
    });
});

test('structural injected stores project newly supplied dictionaries even when metadata already matches', async () => {
    await browser(async root => {
        const native = createLocalizationStore({ locale: 'en', version: 'en-v1' });
        const store = { ...native };
        const commits = [];
        const Probe = () => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push(value.__('hello')); });
            return null;
        };
        await act(async () => root.render(React.createElement(LaravelLocalizationProvider,
            { store, localization: english }, React.createElement(Probe))));
        assert.equal(commits[0], 'Hello');
        assert.equal(store.getSnapshot().__('hello'), 'Hello');
    });
});

test('an opaque injected store retains ready primary text while synchronizing a fallback-only payload', async () => {
    await browser(async root => {
        const initial = { ...english, fallbackLocale: 'fr', fallbackVersion: 'fr-v1' };
        const native = createLocalizationStore(initial);
        const store = { ...native };
        const commits = [];
        const Probe = () => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ text: value.__('hello'), loading: value.loading }); });
            return React.createElement('p', null, value.__('missing'));
        };
        await act(async () => root.render(React.createElement(LaravelLocalizationProvider, {
            store, localization: { ...initial, translations: undefined, fallbackTranslations: { missing: 'Trouvé' } },
        }, React.createElement(Probe))));
        assert.deepEqual(commits[0], { text: 'Hello', loading: false });
        assert.ok(commits.every(commit => commit.text === 'Hello' && !commit.loading));
        assert.equal(document.querySelector('p').textContent, 'Trouvé');
    });
});

test('asynchronous injected stores cannot restore old page text or acknowledge a superseded payload', async () => {
    await browser(async root => {
        const native = createLocalizationStore(english);
        const pending = [];
        const store = { ...native, update: payload => new Promise(resolve => {
            pending.push(() => native.update(payload).then(resolve));
        }) };
        const commits = [];
        const Probe = ({ revision }) => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ revision, locale: value.locale, text: value.__('hello') }); });
            return React.createElement('p', null, value.__('hello'));
        };
        const app = (localization, revision) => React.createElement(LaravelLocalizationProvider,
            { store, localization }, React.createElement(Probe, { revision }));
        await act(async () => root.render(app(english, 1)));
        await act(async () => pending.shift()());
        await act(async () => root.render(app(danish, 2)));
        assert.ok(commits.filter(commit => commit.revision === 2).every(commit => commit.locale === 'da' && commit.text === 'Hej'));
        const french = { locale: 'fr', version: 'fr-v1', translations: { hello: 'Bonjour' } };
        await act(async () => root.render(app(french, 3)));
        await act(async () => pending.shift()()); // The older Danish update completes late.
        assert.equal(document.querySelector('p').textContent, 'Bonjour');
        await act(async () => pending.shift()());
        assert.ok(commits.filter(commit => commit.revision === 3).every(commit => commit.locale === 'fr' && commit.text === 'Bonjour'));
        await act(async () => native.update(english));
        assert.equal(document.querySelector('p').textContent, 'Hello');
    });
});

test('cold React metadata commits the target locale and fallback, deduplicates loads, and ignores stale completions', async () => {
    await browser(async root => {
        const calls = [];
        const store = createLocalizationStore(english, {
            load: (metadata, signal) => new Promise(resolve => calls.push({ metadata, signal, resolve })),
        });
        const commits = [];
        const Probe = ({ revision }) => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ revision, locale: value.locale, text: value.__('hello'), loading: value.loading }); });
            return React.createElement('p', null, value.locale + ':' + value.__('hello'));
        };
        const app = (localization, revision) => React.createElement(React.StrictMode, null,
            React.createElement(LaravelLocalizationProvider, { store, localization }, React.createElement(Probe, { revision })));
        await act(async () => root.render(app(english, 1)));
        const metadata = { locale: 'da', version: 'da-v1', fallbackLocale: 'en', fallbackVersion: 'en-v1' };
        await act(async () => root.render(app(metadata, 2)));
        assert.deepEqual(commits.find(commit => commit.revision === 2), { revision: 2, locale: 'da', text: 'Hello', loading: true });
        assert.equal(calls.length, 1);
        await act(async () => root.render(app({ ...metadata }, 3)));
        assert.equal(calls.length, 1);
        assert.equal(calls[0].signal.aborted, false);
        const french = { locale: 'fr', version: 'fr-v1' };
        await act(async () => root.render(app(french, 4)));
        assert.deepEqual(commits.find(commit => commit.revision === 4), { revision: 4, locale: 'fr', text: 'hello', loading: true });
        assert.equal(calls.length, 2);
        assert.equal(calls[0].signal.aborted, true);
        await act(async () => calls[1].resolve({ ...french, translations: { hello: 'Bonjour' } }));
        await act(async () => calls[0].resolve({ ...metadata, translations: danish.translations }));
        assert.equal(document.querySelector('p').textContent, 'fr:Bonjour');
        assert.ok(commits.filter(commit => commit.revision === 4).every(commit => commit.locale === 'fr' && commit.text !== 'Hej'));
        store.dispose();
    });
});

test('abandoned concurrent React pages do not mutate stores, abort requests, or warm dictionaries', async () => {
    await browser(async root => {
        const calls = [];
        const initial = { ...english, fallbackLocale: 'ru', fallbackVersion: 'ru-v1' };
        const store = createLocalizationStore(initial, {
            load: (metadata, signal) => new Promise(resolve => calls.push({ metadata, signal, resolve })),
        });
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const commits = [];
        let attempted = 0;
        const Probe = ({ revision }) => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ revision, locale: value.locale, text: value.__('hello') }); });
            if (revision === 2) { attempted++; throw gate; }
            return React.createElement('p', null, value.locale + ':' + value.__('hello'));
        };
        const app = (localization, revision) => React.createElement(Suspense, { fallback: 'pending' },
            React.createElement(LaravelLocalizationProvider, { store, localization }, React.createElement(Probe, { revision })));
        await act(async () => root.render(app(initial, 1)));
        assert.equal(calls.length, 1); // Primary ready; fallback request remains active.
        await act(async () => { startTransition(() => root.render(app(danish, 2))); });
        assert.ok(attempted > 0);
        assert.equal(document.querySelector('p').textContent, 'en:Hello');
        assert.equal(store.getSnapshot().locale, 'en');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].signal.aborted, false);
        const french = { locale: 'fr', version: 'fr-v1', translations: { hello: 'Bonjour' } };
        await act(async () => root.render(app(french, 3)));
        assert.equal(calls[0].signal.aborted, true);
        await act(async () => release());
        assert.equal(commits.some(commit => commit.revision === 2), false);
        assert.deepEqual(commits.find(commit => commit.revision === 3), { revision: 3, locale: 'fr', text: 'Bonjour' });
        // An abandoned full dictionary must not have populated the cache.
        await act(async () => root.render(app({ locale: 'da', version: 'da-v1' }, 4)));
        assert.deepEqual(commits.find(commit => commit.revision === 4), { revision: 4, locale: 'da', text: 'hello' });
        assert.equal(calls.length, 2);
        await act(async () => root.render(app(english, 5)));
        assert.equal(calls[1].signal.aborted, true);
        await act(async () => calls[1].resolve(danish));
        assert.equal(document.querySelector('p').textContent, 'en:Hello');
        store.dispose();
    });
});

test('React SSR and hydration project supplied props without mutating an injected store', async () => {
    const calls = [];
    const store = createLocalizationStore(english, { load: async metadata => { calls.push(metadata); return danish; } });
    const commits = [];
    const Probe = () => {
        const value = useTranslation();
        useLayoutEffect(() => { commits.push(value.locale + ':' + value.__('hello')); });
        return React.createElement('p', null, value.locale + ':' + value.__('hello'));
    };
    const app = React.createElement(React.StrictMode, null, React.createElement(LaravelLocalizationProvider,
        { store, localization: danish }, React.createElement(Probe)));
    const markup = renderToString(app);
    assert.equal(markup, '<p>da:Hej</p>');
    assert.equal(store.getSnapshot().locale, 'en');
    assert.equal(calls.length, 0);
    await browser(async root => {
        // Use the ordinary root only as a cleanup owner for the browser harness.
        await act(async () => root.render(null));
        const target = document.createElement('div');
        target.innerHTML = markup;
        document.body.append(target);
        const { hydrateRoot } = await import('react-dom/client');
        const errors = [];
        let hydrated;
        try {
            await act(async () => { hydrated = hydrateRoot(target, app, { onRecoverableError: error => errors.push(error) }); });
            assert.deepEqual(errors, []);
            assert.equal(commits[0], 'da:Hej');
            assert.ok(commits.every(commit => commit === 'da:Hej'));
            assert.equal(calls.length, 0);
        } finally { if (hydrated) await act(async () => hydrated.unmount()); }
    });
    store.dispose();
});

test('a full React SSR payload supersedes an empty initial server snapshot of the same version', async () => {
    const store = createLocalizationStore({ locale: 'en', version: 'en-v1' });
    await store.update(english);
    const Probe = () => React.createElement('p', null, useTranslation().__('hello'));
    assert.equal(store.getServerSnapshot().__('hello'), 'hello');
    assert.equal(renderToString(React.createElement(LaravelLocalizationProvider,
        { store, localization: english }, React.createElement(Probe))), '<p>Hello</p>');
    // Store-only SSR keeps the original fixed snapshot contract.
    assert.equal(renderToString(React.createElement(LaravelLocalizationProvider,
        { store }, React.createElement(Probe))), '<p>hello</p>');
    store.dispose();
});

test('an owned cold React store survives StrictMode replay and cancels its request on unmount', async () => {
    await browser(async root => {
        const calls = [];
        const options = { load: (metadata, signal) => new Promise(resolve => calls.push({ metadata, signal, resolve })) };
        const commits = [];
        const Probe = () => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ locale: value.locale, text: value.__('hello'), loading: value.loading }); });
            return React.createElement('p', null, value.__('hello'));
        };
        await act(async () => root.render(React.createElement(React.StrictMode, null,
            React.createElement(LaravelLocalizationProvider, { localization: { locale: 'da', version: 'da-v1' }, options },
                React.createElement(Probe)))));
        assert.deepEqual(commits[0], { locale: 'da', text: 'hello', loading: true });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].signal.aborted, false);
        await act(async () => calls[0].resolve(danish));
        assert.equal(document.querySelector('p').textContent, 'Hej');
        await act(async () => root.render(React.createElement(React.StrictMode, null,
            React.createElement(LaravelLocalizationProvider, { localization: { locale: 'fr', version: 'fr-v1' }, options },
                React.createElement(Probe)))));
        assert.equal(calls.length, 2);
        await act(async () => root.render(null));
        assert.equal(calls[1].signal.aborted, true);
    });
});

test('cold React metadata without a loader commits its own missing-dictionary error', async () => {
    await browser(async root => {
        const commits = [];
        const Probe = ({ revision }) => {
            const value = useTranslation();
            useLayoutEffect(() => { commits.push({ revision, locale: value.locale, text: value.__('hello'), loading: value.loading, error: value.error }); });
            return null;
        };
        const app = (localization, revision) => React.createElement(LaravelLocalizationProvider,
            { localization }, React.createElement(Probe, { revision }));
        await act(async () => root.render(app(english, 1)));
        await act(async () => root.render(app({ locale: 'da', version: 'da-v1' }, 2)));
        const first = commits.find(commit => commit.revision === 2);
        assert.equal(first.locale, 'da');
        assert.equal(first.text, 'hello');
        assert.equal(first.loading, false);
        assert.match(first.error.message, /Missing primary dictionary/);
    });
});
