import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MessageChannel } from 'node:worker_threads';
import { JSDOM } from 'jsdom';

const english = { locale: 'en', version: 'en-v1', translations: { hello: 'Hello' } };
const danish = { locale: 'da', version: 'da-v1', translations: { hello: 'Hej' } };

/** Inspect the installed tree, including nested copies that are not root-resolvable. */
export function assertFrameworkTree({ npm, directory, absent, label }) {
    const tree = JSON.parse(npm(['ls', '--all', '--json'], directory));
    const installed = new Map();
    function visit(dependencies) {
        for (const [name, node] of Object.entries(dependencies || {})) {
            // npm also reports unmet optional peers as placeholders without a version.
            if (typeof node.version === 'string') {
                const versions = installed.get(name) || new Set();
                versions.add(node.version);
                installed.set(name, versions);
            }
            visit(node.dependencies);
        }
    }
    visit(tree.dependencies);
    for (const name of absent) {
        assert.ok(!installed.has(name), label + ' must not install ' + name + ' at any depth');
        if (name === 'vue') {
            assert.ok(![...installed.keys()].some(dependency => dependency.startsWith('@vue/')),
                label + ' must not install Vue runtime/compiler packages at any depth');
        }
    }
    const frameworks = ['react', 'react-dom', 'vue', 'svelte'];
    const present = frameworks.filter(name => installed.has(name))
        .map(name => name + '@' + [...installed.get(name)].sort().join(','));
    console.log(label + ' installed: ' + (present.join(', ') || 'no frameworks') + '; absent: ' + absent.join(', '));
    return installed;
}

async function browserSmoke(code, markup) {
    const dom = new JSDOM('<div id="root">' + markup + '</div>', {
        url: 'https://example.test', runScripts: 'outside-only', pretendToBeVisual: true,
    });
    const channels = [];
    const warnings = [];
    dom.window.MessageChannel = class extends MessageChannel {
        constructor() { super(); channels.push(this); }
    };
    dom.window.console.warn = (...args) => warnings.push(args.join(' '));
    dom.window.console.error = (...args) => warnings.push(args.join(' '));
    try {
        dom.window.eval(code);
        await dom.window.FrameworkConsumer.smoke();
        assert.deepEqual(warnings, [], 'SSR markup must hydrate without warnings');
    } finally {
        for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
        dom.window.close();
    }
}

/** Sibling projects cannot inherit React or typings from the React consumer. */
export async function frameworkConsumers({ temporaryRoot, archive, packageName, npm, run, esbuild }) {
    const fixtures = [];
    const entry = name => JSON.stringify(packageName + '/' + name + '.js');
    async function project(name, packages, absent) {
        const directory = path.join(temporaryRoot, name);
        await fs.mkdir(directory);
        await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({
            name: 'localeinator-' + name + '-consumer', private: true, type: 'module', version: '1.0.0',
        }));
        npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', archive, ...packages], directory);
        assertFrameworkTree({ npm, directory, absent, label: name });
        const require = createRequire(path.join(directory, 'package.json'));
        const fromPackage = createRequire(require.resolve(packageName + '/core.js'));
        for (const dependency of absent) {
            assert.throws(() => fromPackage.resolve(dependency), { code: 'MODULE_NOT_FOUND' },
                name + ' consumer must not install ' + dependency);
        }
        return directory;
    }
    async function bundle(directory, contents, forbidden, define = {}) {
        const result = await esbuild.build({
            absWorkingDir: directory, bundle: true, platform: 'browser', format: 'iife',
            globalName: 'FrameworkConsumer', write: false, metafile: true, define,
            conditions: ['development'],
            stdin: { contents, sourcefile: 'consumer.js', resolveDir: directory },
        });
        assert.ok(!Object.keys(result.metafile.inputs).some(file =>
            forbidden.test(file.replaceAll('\\', '/'))), 'unrelated framework or parser entered the browser bundle');
        return result.outputFiles[0].text;
    }

    const core = await project('core', [], ['react', 'react-dom', 'vue', 'svelte']);
    await fs.writeFile(path.join(core, 'consumer.mjs'), `
import assert from 'node:assert/strict';
import { createLocalizationStore } from ${entry('core')};
const store = createLocalizationStore(${JSON.stringify(english)});
assert.equal(store.__('hello'), 'Hello');
await store.update(${JSON.stringify(danish)});
assert.equal(store.getSnapshot().locale, 'da');
assert.equal(store.__('hello'), 'Hej');
store.dispose();
`);
    run(process.execPath, ['consumer.mjs'], core);
    await bundle(core, `import { createLocalizationStore } from ${entry('core')};
export const store = createLocalizationStore(${JSON.stringify(english)});`,
    /node_modules\/(?:react|react-dom|vue|svelte|php-parser)\/|phpLangParser/);
    await fs.writeFile(path.join(core, 'types.ts'), `
import { createLocalizationStore, type LocalizationPayload, type LaravelTranslate } from ${entry('core')};
const payload: LocalizationPayload = ${JSON.stringify(english)};
const store = createLocalizationStore(payload);
const translated: string = store.__('hello', { name: 'Ada' });
const plural: string = store.transChoice('items', 2, { count: 2 });
void translated; void plural;
const known: LaravelTranslate<'hello'> = store.__;
known('hello');
// @ts-expect-error An opted-in key union rejects unknown keys.
known('missing');
// @ts-expect-error Counts are numbers.
store.transChoice('items', 'two');
// @ts-expect-error Node globals must not leak into browser consumers.
process.cwd();
`);
    fixtures.push({ directory: core, forbidFrameworkTypes: true });

    const vue = await project('vue', ['vue@3.5.48'], ['react', 'react-dom', 'svelte']);
    const vueApp = `
const makeApp = getPayload => ({ setup() {
    const localization = useTranslation(getPayload);
    return () => h('p', localization.snapshot.value.locale + ':' + localization.__('hello'));
} });
`;
    await fs.writeFile(path.join(vue, 'ssr.mjs'), `
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { useTranslation } from ${entry('vue')};
${vueApp}
const markup = await renderToString(createSSRApp(makeApp(() => (${JSON.stringify(english)}))));
console.log(JSON.stringify(markup));
`);
    const vueMarkup = JSON.parse(run(process.execPath, ['ssr.mjs'], vue));
    assert.match(vueMarkup, /en:Hello/);
    const vueBundle = await bundle(vue, `
import { createSSRApp, h, shallowRef, nextTick } from 'vue';
import { useTranslation } from ${entry('vue')};
${vueApp}
export async function smoke() {
    const payload = shallowRef(${JSON.stringify(english)});
    const app = createSSRApp(makeApp(() => payload.value));
    app.mount(document.getElementById('root'));
    try {
        await nextTick();
        if (document.querySelector('p').textContent !== 'en:Hello') throw new Error('Vue hydration failed');
        payload.value = ${JSON.stringify(danish)};
        await nextTick();
        if (document.querySelector('p').textContent !== 'da:Hej') throw new Error('Vue prop update failed');
    } finally { app.unmount(); }
}
`, /node_modules\/(?:react|react-dom|svelte|php-parser)\/|phpLangParser/, {
        __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    });
    await browserSmoke(vueBundle, vueMarkup);
    await fs.writeFile(path.join(vue, 'types.ts'), `
import { shallowRef } from 'vue';
import { useTranslation, type LocalizationPayload } from ${entry('vue')};
const payload = shallowRef<LocalizationPayload>(${JSON.stringify(english)});
const localization = useTranslation(() => payload.value);
const text: string = localization.__('hello');
const locale: string = localization.snapshot.value.locale;
void text; void locale;
// @ts-expect-error Counts are numbers.
localization.transChoice('items', 'two');
// @ts-expect-error Node globals must not leak into browser consumers.
process.cwd();
`);
    fixtures.push({ directory: vue });

    const svelte = await project('svelte', ['svelte@5.63.0'], ['react', 'react-dom', 'vue']);
    const requireSvelte = createRequire(path.join(svelte, 'package.json'));
    const { compile } = requireSvelte('svelte/compiler');
    const component = `
<script>
    import { useTranslation } from ${entry('svelte')};
    let { localization } = $props();
    const translations = useTranslation(() => localization);
    export function changeLocale(payload) { localization = payload; }
</script>
<p>{$translations.locale}:{$translations.__('hello')}</p>
`;
    for (const [generate, filename] of [['server', 'server.mjs'], ['client', 'client.mjs']]) {
        await fs.writeFile(path.join(svelte, filename), compile(component, {
            filename: 'Consumer.svelte', generate, dev: true,
        }).js.code);
    }
    await fs.writeFile(path.join(svelte, 'ssr.mjs'), `
import { render } from 'svelte/server';
import Consumer from './server.mjs';
const result = render(Consumer, { props: { localization: ${JSON.stringify(english)} } });
console.log(JSON.stringify(result.body));
`);
    const svelteMarkup = JSON.parse(run(process.execPath, ['--conditions=development', 'ssr.mjs'], svelte));
    assert.match(svelteMarkup, /en:Hello/);
    const svelteBundle = await bundle(svelte, `
import { hydrate, flushSync, tick, unmount } from 'svelte';
import Consumer from './client.mjs';
export async function smoke() {
    const instance = hydrate(Consumer, {
        target: document.getElementById('root'), props: { localization: ${JSON.stringify(english)} },
    });
    try {
        flushSync();
        await tick();
        if (document.querySelector('p').textContent !== 'en:Hello') throw new Error('Svelte hydration failed');
        instance.changeLocale(${JSON.stringify(danish)});
        flushSync();
        await tick();
        if (document.querySelector('p').textContent !== 'da:Hej') throw new Error('Svelte prop update failed');
    } finally { await unmount(instance); }
}
`, /node_modules\/(?:react|react-dom|vue|php-parser)\/|phpLangParser/);
    await browserSmoke(svelteBundle, svelteMarkup);
    await fs.writeFile(path.join(svelte, 'types.ts'), `
import type { Readable } from 'svelte/store';
import { useTranslation, type LocalizationPayload, type LocalizationSnapshot } from ${entry('svelte')};
const payload: LocalizationPayload = ${JSON.stringify(english)};
const localization = useTranslation(() => payload);
const readable: Readable<LocalizationSnapshot> = localization;
const update: Promise<void> = localization.update(payload);
void readable; void update;
// @ts-expect-error A locale requires a version.
localization.update({ locale: 'da' });
// @ts-expect-error Node globals must not leak into browser consumers.
process.cwd();
`);
    fixtures.push({ directory: svelte });

    return fixtures;
}
