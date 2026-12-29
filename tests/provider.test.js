import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import axios from 'axios';
import { LocalizationProvider, useLocalization } from '../index.js';

test('server markup hydrates safely, persisted locale loads after mount and the latest switch wins', async () => {
    let latest;
    const Probe = () => {
        latest = useLocalization();
        return React.createElement('p', null, latest.locale + ':' + latest.loading + ':' + latest.t('hi') + ':' + latest.t('fallback'));
    };
    const app = React.createElement(LocalizationProvider, { defaultLocale: 'en', fallbackLocale: 'en' }, React.createElement(Probe));
    const serverMarkup = renderToString(app);
    assert.match(serverMarkup, /en:true:hi:fallback/);
    const dom = new JSDOM('<div id="root">' + serverMarkup + '</div>', { url: 'https://example.test' });
    const previousAxiosGet = axios.get;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const calls = [];
    axios.get = (url, { signal }) => new Promise((resolve, reject) => calls.push({ url, signal, resolve: data => resolve({ data }), reject }));
    dom.window.localStorage.setItem('locale', 'da');
    const errors = [];
    const { hydrateRoot } = await import('react-dom/client');
    let root;
    const resolve = (url, data) => {
        const call = calls.find(item => item.url === url && !item.settled && !item.signal.aborted);
        assert.ok(call, 'expected a request to ' + url);
        call.settled = true;
        call.resolve(data);
        return call;
    };
    try {
        await act(async () => { root = hydrateRoot(document.getElementById('root'), app, { onRecoverableError: error => errors.push(error) }); });
        assert.deepEqual(errors, []);
        assert.equal(latest.locale, 'en');
        await act(async () => {
            resolve('/lang/da', { hi: 'Hej' });
            resolve('/lang/available-locales', ['da', 'en', 'fr']);
        });
        assert.equal(latest.locale, 'da');
        assert.equal(latest.t('hi'), 'Hej');
        assert.equal(latest.loading, false);
        assert.equal(latest.t('fallback'), 'fallback');
        await act(async () => { resolve('/lang/en', { hi: 'Hello', fallback: 'Fallback' }); });
        assert.equal(latest.t('fallback'), 'Fallback');
        assert.deepEqual(latest.availableLocales, ['da', 'en', 'fr']);
        assert.equal(latest.loading, false);
        await act(async () => { void latest.switchLocale('fr'); });
        const old = calls.filter(item => !item.settled);
        await act(async () => { void latest.switchLocale('en'); });
        assert.ok(old.every(item => item.signal.aborted));
        await act(async () => { resolve('/lang/en', { hi: 'English' }); });
        assert.equal(latest.locale, 'en');
        assert.equal(latest.loading, false);
        assert.equal(window.localStorage.getItem('locale'), 'en');
        await act(async () => { old.forEach(item => item.resolve({ hi: 'Late' })); });
        assert.equal(latest.locale, 'en');
        assert.equal(latest.t('hi'), 'English');
        assert.equal(window.localStorage.getItem('locale'), 'en');
        await act(async () => { void latest.switchLocale('da'); });
        const pending = calls.filter(item => !item.settled && !item.signal.aborted);
        await act(async () => { root.unmount(); root = null; });
        assert.ok(pending.every(item => item.signal.aborted));
    } finally {
        if (root) await act(async () => root.unmount());
        axios.get = previousAxiosGet;
        dom.window.close();
        delete globalThis.window;
        delete globalThis.document;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});

test('blocked browser storage does not prevent loading and switching locales', async () => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' });
    Object.defineProperty(dom.window, 'localStorage', {
        get() { throw new Error('Storage disabled'); },
    });
    const previousAxiosGet = axios.get;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    axios.get = async url => ({ data: url.endsWith('available-locales') ? ['en', 'da'] : { hi: url.endsWith('/da') ? 'Hej' : 'Hello' } });
    const { createRoot } = await import('react-dom/client');
    let latest;
    const Probe = () => {
        latest = useLocalization();
        return React.createElement('p', null, latest.t('hi'));
    };
    const root = createRoot(document.getElementById('root'));
    try {
        await act(async () => root.render(React.createElement(LocalizationProvider, null, React.createElement(Probe))));
        assert.equal(latest.t('hi'), 'Hello');
        await act(async () => { await latest.switchLocale('da'); });
        assert.equal(latest.locale, 'da');
        assert.equal(latest.t('hi'), 'Hej');
    } finally {
        await act(async () => root.unmount());
        axios.get = previousAxiosGet;
        dom.window.close();
        delete globalThis.window;
        delete globalThis.document;
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
});
