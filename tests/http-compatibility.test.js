import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import axios from 'axios';
import { LocalizationProvider, useLocalization } from '../index.js';

const mountProvider = async (props = {}) => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://app.example.test' });
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root'));
    let value;
    const Probe = () => {
        value = useLocalization();
        return React.createElement('p', null, value.t('welcome'));
    };
    try {
        await act(async () => root.render(
            React.createElement(LocalizationProvider, props, React.createElement(Probe)),
        ));
    } catch (error) {
        await act(async () => root.unmount());
        dom.window.close();
        globalThis.window = previousWindow;
        globalThis.document = previousDocument;
        globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
        throw error;
    }
    return {
        get value() { return value; },
        get text() { return document.getElementById('root').textContent; },
        async close() {
            await act(async () => root.unmount());
            dom.window.close();
            globalThis.window = previousWindow;
            globalThis.document = previousDocument;
            globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
        },
    };
};

const response = (config, data, status = 200) => ({
    config,
    data: JSON.stringify(data),
    headers: { 'content-type': 'application/json' },
    status,
    statusText: status === 200 ? 'OK' : 'Service Unavailable',
});

test('provider honors application Axios defaults, adapters and request/response interceptors', async () => {
    const previousAdapter = axios.defaults.adapter;
    const previousBaseURL = axios.defaults.baseURL;
    const previousHeaders = axios.defaults.headers.common;
    const previousCredentials = axios.defaults.withCredentials;
    const requests = [];
    axios.defaults.baseURL = 'https://api.example.test/tenant';
    axios.defaults.headers.common = { ...previousHeaders, 'X-Application': 'locale-consumer' };
    axios.defaults.withCredentials = true;
    axios.defaults.adapter = async config => {
        requests.push(config);
        return response(config, {
            payload: config.url.endsWith('/available-locales') ? ['en', 'da'] : { welcome: 'From application transport' },
        });
    };
    const requestInterceptor = axios.interceptors.request.use(config => {
        config.headers.set('X-Request-Interceptor', 'present');
        return config;
    });
    const responseInterceptor = axios.interceptors.response.use(result => {
        result.data = result.data.payload;
        return result;
    });
    let provider;
    try {
        provider = await mountProvider();
        assert.equal(provider.text, 'From application transport');
        assert.deepEqual(provider.value.availableLocales, ['en', 'da']);
        assert.equal(provider.value.loading, false);
        assert.equal(requests.length, 2);
        assert.deepEqual(requests.map(config => axios.getUri(config)).sort(), [
            'https://api.example.test/tenant/lang/available-locales',
            'https://api.example.test/tenant/lang/en',
        ]);
        for (const config of requests) {
            assert.equal(config.headers.get('X-Application'), 'locale-consumer');
            assert.equal(config.headers.get('X-Request-Interceptor'), 'present');
            assert.equal(config.withCredentials, true);
            assert.equal(config.timeout, 10_000);
            assert.ok(config.signal instanceof AbortSignal);
        }
    } finally {
        if (provider) await provider.close();
        axios.interceptors.request.eject(requestInterceptor);
        axios.interceptors.response.eject(responseInterceptor);
        axios.defaults.adapter = previousAdapter;
        axios.defaults.baseURL = previousBaseURL;
        axios.defaults.headers.common = previousHeaders;
        axios.defaults.withCredentials = previousCredentials;
    }
});

test('HTTP and timeout failures retain Axios diagnostics while fallback and locale switches settle', async () => {
    const previousAdapter = axios.defaults.adapter;
    const previousConsoleError = console.error;
    const diagnostics = [];
    const failures = new Map();
    const interceptedFailures = [];
    console.error = (...args) => diagnostics.push(args);
    axios.defaults.adapter = async config => {
        if (config.url.endsWith('/en')) return response(config, { welcome: 'Fallback English' });
        const timeout = config.url.endsWith('/fr');
        const error = timeout
            ? new axios.AxiosError('timeout of 10000ms exceeded', axios.AxiosError.ECONNABORTED, config)
            : new axios.AxiosError('Request failed with status code 503', axios.AxiosError.ERR_BAD_RESPONSE,
                config, undefined, response(config, { message: 'Unavailable' }, 503));
        failures.set(config.url, error);
        throw error;
    };
    const responseInterceptor = axios.interceptors.response.use(undefined, error => {
        interceptedFailures.push(error);
        return Promise.reject(error);
    });
    let provider;
    try {
        provider = await mountProvider();
        assert.equal(provider.value.t('welcome'), 'Fallback English');
        assert.deepEqual(provider.value.availableLocales, []);
        const availableFailure = failures.get('/lang/available-locales');
        assert.ok(availableFailure);
        assert.ok(diagnostics.some(([message, error]) => message === 'Failed to fetch available locales' && error === availableFailure));

        for (const locale of ['da', 'fr']) {
            let result;
            await act(async () => { result = await provider.value.switchLocale(locale); });
            assert.equal(result, undefined);
            assert.equal(provider.value.locale, 'en');
            assert.equal(provider.value.loading, false);
            assert.equal(provider.value.t('welcome'), 'Fallback English');
            const failure = failures.get('/lang/' + locale);
            assert.ok(failure);
            assert.ok(interceptedFailures.includes(failure));
            assert.ok(diagnostics.some(([message, error]) => message === 'Failed to load translations for locale: ' + locale && error === failure));
        }

        const httpFailure = failures.get('/lang/da');
        assert.equal(axios.isAxiosError(httpFailure), true);
        assert.equal(httpFailure.code, 'ERR_BAD_RESPONSE');
        assert.equal(httpFailure.response.status, 503);
        assert.equal(httpFailure.config.url, '/lang/da');
        const timeoutFailure = failures.get('/lang/fr');
        assert.equal(timeoutFailure.code, 'ECONNABORTED');
        assert.equal(timeoutFailure.config.timeout, 10_000);
        assert.equal(timeoutFailure.response, undefined);
    } finally {
        if (provider) await provider.close();
        axios.interceptors.response.eject(responseInterceptor);
        axios.defaults.adapter = previousAdapter;
        console.error = previousConsoleError;
    }
});
