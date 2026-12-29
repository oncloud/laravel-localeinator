import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { effectScope, nextTick, shallowRef } from 'vue';
import { JSDOM } from 'jsdom';
import { LaravelLocalizationProvider, useTranslation } from '../react.js';
import { useTranslation as useVueTranslation } from '../vue.js';
import { createLocalizationStore } from '../core.js';

const english = { locale: 'en', version: 'en-v1', translations: { hello: 'Hello' } };
const danish = { locale: 'da', version: 'da-v1', translations: { hello: 'Hej' } };

test('React server rendering uses its own authoritative payload without requests', () => {
    let requests = 0;
    const options = { load: async () => { requests++; return english; } };
    const Probe = () => React.createElement('p', null, useTranslation().__('hello'));
    const render = localization => renderToString(React.createElement(LaravelLocalizationProvider,
        { localization, options }, React.createElement(Probe)));
    assert.equal(render(english), '<p>Hello</p>');
    assert.equal(render(danish), '<p>Hej</p>');
    assert.equal(render(english), '<p>Hello</p>');
    assert.equal(requests, 0);
});

test('React hydrates server props and follows later prop changes in StrictMode', async () => {
    let latest;
    const Probe = () => {
        latest = useTranslation();
        return React.createElement('p', null, latest.locale + ':' + latest.__('hello'));
    };
    const app = localization => React.createElement(React.StrictMode, null,
        React.createElement(LaravelLocalizationProvider, { localization }, React.createElement(Probe)));
    const markup = renderToString(app(english));
    const dom = new JSDOM('<div id="root">' + markup + '</div>', { url: 'https://example.test' });
    dom.window.localStorage.setItem('locale', 'fr');
    const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { hydrateRoot } = await import('react-dom/client');
    const errors = [];
    let root;
    try {
        await act(async () => {
            root = hydrateRoot(document.getElementById('root'), app(english), {
                onRecoverableError: error => errors.push(error),
            });
        });
        assert.deepEqual(errors, []);
        assert.equal(latest.locale, 'en');
        assert.equal(document.querySelector('p').textContent, 'en:Hello');
        await act(async () => root.render(app(danish)));
        assert.equal(latest.locale, 'da');
        assert.equal(document.querySelector('p').textContent, 'da:Hej');
        assert.equal(window.localStorage.getItem('locale'), 'fr');
    } finally {
        if (root) await act(async () => root.unmount());
        dom.window.close();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    }
});

test('Vue follows a server-prop ref and stops its watcher when the scope is disposed', async () => {
    const payload = shallowRef(english);
    const scope = effectScope();
    const localization = scope.run(() => useVueTranslation(payload));
    assert.equal(localization.__('hello'), 'Hello');
    payload.value = danish;
    await nextTick();
    assert.equal(localization.snapshot.value.locale, 'da');
    assert.equal(localization.__('hello'), 'Hej');
    scope.stop();
    payload.value = english;
    await nextTick();
    assert.equal(localization.snapshot.value.locale, 'da');
});

test('Vue does not dispose an application-owned store', async () => {
    const store = createLocalizationStore(english);
    const scope = effectScope();
    const localization = scope.run(() => useVueTranslation(store));
    scope.stop();
    await store.update(danish);
    assert.equal(store.getSnapshot().__('hello'), 'Hej');
    assert.equal(localization.snapshot.value.__('hello'), 'Hello');
    store.dispose();
});

test('equivalent React server metadata rerenders share an in-flight dictionary load', async () => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' });
    const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const calls = [];
    const options = { load: (_metadata, signal) => new Promise(resolve => calls.push({ signal, resolve })) };
    let latest;
    const Probe = () => { latest = useTranslation(); return React.createElement('p', null, latest.__('hello')); };
    const app = () => React.createElement(LaravelLocalizationProvider,
        { localization: { locale: 'da', version: 'da-v1' }, options }, React.createElement(Probe));
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root'));
    try {
        await act(async () => root.render(app()));
        assert.equal(calls.length, 1);
        await act(async () => root.render(app()));
        assert.equal(calls.length, 1);
        assert.equal(calls[0].signal.aborted, false);
        await act(async () => { calls[0].resolve(danish); });
        assert.equal(latest.__('hello'), 'Hej');
        assert.equal(latest.loading, false);
    } finally {
        await act(async () => root.unmount());
        dom.window.close();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    }
});
