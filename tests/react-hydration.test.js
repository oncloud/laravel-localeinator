import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act, Suspense, useEffect, useLayoutEffect } from 'react';
import { renderToString } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { LaravelLocalizationProvider, useTranslation } from '../react.js';
import { createLocalizationStore } from '../core.js';

const english = { locale: 'en', version: 'en-v1', translations: { hello: 'Hello' } };
const danish = { locale: 'da', version: 'da-v1', translations: { hello: 'Hej' } };

test('a delayed Suspense consumer hydrates the fixed server snapshot before observing a live store update', async () => {
    const store = createLocalizationStore(english);
    const commits = [];
    let client = false;
    let ready = false;
    let attempts = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const Deferred = ({ children }) => {
        if (client && !ready) { attempts++; throw gate; }
        return children;
    };
    const Probe = () => {
        const value = useTranslation();
        const text = value.locale + ':' + value.__('hello');
        useLayoutEffect(() => { commits.push(text); });
        return React.createElement('p', null, text);
    };
    const UpdateSibling = () => {
        useEffect(() => { void store.update(danish); }, []);
        return null;
    };
    // The provider receives only a store: no changing localization prop can
    // project, acknowledge, or otherwise mask this imperative update.
    const app = React.createElement(LaravelLocalizationProvider, { store },
        React.createElement(UpdateSibling),
        React.createElement(Suspense, { fallback: 'pending' },
            React.createElement(Deferred, null, React.createElement(Probe))));
    const markup = renderToString(app);
    assert.equal(markup, '<!--$--><p>en:Hello</p><!--/$-->');
    assert.deepEqual(commits, []);

    const dom = new JSDOM('<div id="root">' + markup + '</div>', { url: 'https://example.test' });
    const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const recoverable = [];
    const consoleErrors = [];
    const previousConsoleError = console.error;
    console.error = (...args) => { consoleErrors.push(args); };
    const { hydrateRoot } = await import('react-dom/client');
    const target = document.getElementById('root');
    let root;
    try {
        client = true;
        await act(async () => {
            root = hydrateRoot(target, app, { onRecoverableError: error => recoverable.push(error) });
        });
        assert.ok(attempts > 0, 'the client must attempt and defer the boundary before it is released');
        assert.equal(store.getSnapshot().locale, 'da', 'the sibling has already published the live dictionary');
        assert.equal(store.getServerSnapshot().locale, 'en');
        assert.deepEqual(commits, [], 'the deferred consumer has not committed yet');
        assert.equal(target.querySelector('p').textContent, 'en:Hello', 'the completed server boundary remains visible');

        await act(async () => { ready = true; release(); });

        assert.deepEqual(recoverable.map(error => error.message), [], 'hydration must not recover by replacing server markup');
        assert.deepEqual(consoleErrors, [], 'hydration must not emit warnings');
        assert.equal(commits[0], 'en:Hello', 'the first consumer commit must hydrate its server selection');
        assert.equal(commits.at(-1), 'da:Hej', 'the hydrated consumer must then receive the pending live selection');
        assert.equal(target.querySelector('p').textContent, 'da:Hej');
    } finally {
        if (root) await act(async () => root.unmount());
        console.error = previousConsoleError;
        dom.window.close();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        store.dispose();
    }
});
