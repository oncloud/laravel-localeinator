import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import axios from 'axios';
import { LocalizationProvider, useLocalization } from '../index.js';

const browser = t => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' });
    const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    t.after(() => {
        dom.window.close();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    });
    return dom;
};

test('useLocalization retains undefined outside a provider', () => {
    let value = 'not rendered';
    const Probe = () => {
        value = useLocalization();
        return null;
    };
    assert.equal(renderToString(React.createElement(Probe)), '');
    assert.equal(value, undefined);
});

test('unrelated parent renders preserve context and callback identity', async t => {
    const dom = browser(t);
    const previousGet = axios.get;
    t.after(() => { axios.get = previousGet; });
    axios.get = async url => ({ data: url.endsWith('available-locales') ? ['en'] : { hello: 'Hello' } });
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.window.document.getElementById('root'));
    let latest;
    let renders = 0;
    const Probe = ({ revision }) => {
        latest = useLocalization();
        renders++;
        return React.createElement('p', null, revision + ':' + latest.t('hello'));
    };
    const app = revision => React.createElement(LocalizationProvider, null,
        React.createElement(Probe, { revision }));
    try {
        await act(async () => root.render(app(1)));
        assert.equal(latest.loading, false);
        const previousValue = latest;
        const previousRenders = renders;
        await act(async () => root.render(app(2)));
        assert.ok(renders > previousRenders, 'probe must observe the parent rerender');
        assert.equal(dom.window.document.querySelector('p').textContent, '2:Hello');
        assert.strictEqual(latest, previousValue);
        assert.strictEqual(latest.t, previousValue.t);
        assert.strictEqual(latest.switchLocale, previousValue.switchLocale);
        assert.deepEqual(Object.keys(latest).sort(), [
            'availableLocales', 'fallbackLocale', 'loading', 'locale', 'switchLocale', 't',
        ]);
    } finally {
        await act(async () => root.unmount());
    }
});

test('StrictMode cleanup cancels obsolete loads and ignores their late results', async t => {
    const dom = browser(t);
    const previousGet = axios.get;
    t.after(() => { axios.get = previousGet; });
    const calls = [];
    axios.get = (url, { signal }) => new Promise(resolve => {
        const call = {
            url, signal, settled: false,
            resolve(data) {
                call.settled = true;
                resolve({ data });
            },
        };
        calls.push(call);
    });
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.window.document.getElementById('root'));
    let mounted = true;
    let latest;
    const Probe = () => {
        latest = useLocalization();
        return React.createElement('p', null, latest.t('hello'));
    };
    try {
        await act(async () => root.render(React.createElement(React.StrictMode, null,
            React.createElement(LocalizationProvider, null, React.createElement(Probe)))));
        const obsolete = calls.filter(call => call.signal.aborted);
        const current = calls.filter(call => !call.signal.aborted);
        assert.ok(obsolete.some(call => call.url === '/lang/en'));
        assert.ok(obsolete.some(call => call.url === '/lang/available-locales'));
        assert.ok(current.some(call => call.url === '/lang/en'));
        await act(async () => {
            for (const call of current) {
                call.resolve(call.url.endsWith('available-locales') ? ['en', 'da'] : { hello: 'Current' });
            }
        });
        assert.equal(latest.t('hello'), 'Current');
        assert.deepEqual(latest.availableLocales, ['en', 'da']);
        assert.equal(latest.loading, false);
        await act(async () => {
            for (const call of obsolete) {
                call.resolve(call.url.endsWith('available-locales') ? ['obsolete'] : { hello: 'Obsolete' });
            }
        });
        assert.equal(latest.t('hello'), 'Current');
        assert.deepEqual(latest.availableLocales, ['en', 'da']);
        await act(async () => { void latest.switchLocale('da'); });
        const pending = calls.filter(call => !call.settled && !call.signal.aborted);
        assert.ok(pending.length > 0);
        await act(async () => root.unmount());
        mounted = false;
        assert.ok(pending.every(call => call.signal.aborted));
    } finally {
        if (mounted) await act(async () => root.unmount());
    }
});

test('concurrent callers of the same locale switch all await its active request', async t => {
    const dom = browser(t);
    const previousGet = axios.get;
    t.after(() => { axios.get = previousGet; });
    let complete;
    axios.get = async url => {
        if (url.endsWith('available-locales')) return { data: ['en', 'da'] };
        if (url.endsWith('/en')) return { data: { hello: 'Hello' } };
        return new Promise(resolve => { complete = () => resolve({ data: { hello: 'Hej' } }); });
    };
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.window.document.getElementById('root'));
    let latest;
    const Probe = () => { latest = useLocalization(); return null; };
    try {
        await act(async () => root.render(React.createElement(LocalizationProvider, null, React.createElement(Probe))));
        let first, second, firstFinished = false, secondFinished = false;
        await act(async () => {
            first = latest.switchLocale('da').then(() => { firstFinished = true; });
            second = latest.switchLocale('da').then(() => { secondFinished = true; });
            await Promise.resolve();
        });
        assert.equal(firstFinished, false);
        assert.equal(secondFinished, false);
        await act(async () => { complete(); await Promise.all([first, second]); });
        assert.equal(firstFinished, true);
        assert.equal(secondFinished, true);
        assert.equal(latest.locale, 'da');
        assert.equal(latest.t('hello'), 'Hej');
    } finally { await act(async () => root.unmount()); }
});
