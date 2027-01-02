import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { MessageChannel } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { assertFrameworkTree, frameworkConsumers } from '../tests/framework-consumers.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const packageJson = JSON.parse(await fs.readFile(path.join(repository, 'package.json'), 'utf8'));
const reactVersion = process.env.CONSUMER_REACT_VERSION || '19.3.1';
const compilers = (process.env.CONSUMER_TYPESCRIPT_VERSIONS || '5.9.3,7.1.2').split(',');

// Invoke npm through Node so paths containing spaces also work on Windows.
function npmEntrypoint() {
    if (process.env.npm_execpath && /npm(?:-cli)?\.[cm]?js$/.test(process.env.npm_execpath)) {
        return process.env.npm_execpath;
    }
    for (const directory of (process.env.PATH || '').split(path.delimiter)) {
        const cli = path.join(directory, 'node_modules/npm/bin/npm-cli.js');
        if (existsSync(cli)) return cli;
        const executable = path.join(directory, 'npm');
        if (process.platform !== 'win32' && existsSync(executable)) return realpathSync(executable);
    }
    throw new Error('Cannot locate npm. Run this check with npm run test:consumers.');
}
const npmCli = npmEntrypoint();
const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'localeinator-consumer-'));
const consumer = path.join(temporaryRoot, 'react');

function run(command, args, cwd = consumer) {
    const result = spawnSync(command, args, {
        cwd, encoding: 'utf8', env: { ...process.env, NODE_PATH: '' },
        maxBuffer: 8 * 1024 * 1024,
    });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, [command + ' ' + args.join(' '), result.stdout, result.stderr].join('\n'));
    return result.stdout;
}
const npm = (args, cwd) => run(process.execPath, [npmCli, ...args], cwd);
const install = packages => npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', ...packages]);

try {
    await fs.mkdir(consumer);
    const packed = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', consumer], repository))[0];
    assert.ok(packed.files.some(file => file.path.endsWith('.d.ts')), 'tarball must include declarations');
    assert.ok(packed.files.some(file => file.path === packageJson.bin['laravel-localeinator']), 'tarball must include CLI');
    await fs.writeFile(path.join(consumer, 'package.json'), JSON.stringify({
        private: true, type: 'module', name: 'localeinator-isolated-consumer', version: '1.0.0',
    }));
    install([
        path.join(consumer, packed.filename),
        'react@' + reactVersion, 'react-dom@' + reactVersion,
        'esbuild@' + (process.env.CONSUMER_ESBUILD_VERSION || '0.27.4'),
    ]);
    const installed = path.join(consumer, 'node_modules', ...packageJson.name.split('/'));
    assert.ok(!realpathSync(installed).startsWith(repository), 'test must use the installed tarball');
    npm(['ls', 'react', 'react-dom']);
    assertFrameworkTree({ npm, directory: consumer, absent: ['vue', 'svelte'], label: 'react' });

    await fs.writeFile(path.join(consumer, 'ssr.mjs'), `
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { LocalizationProvider, useLocalization } from ${JSON.stringify(packageJson.name)};
import { LocalizationProvider as Legacy } from ${JSON.stringify(packageJson.name + '/src/context/LocalizationContext.js')};
import { LaravelLocalizationProvider, useTranslation } from ${JSON.stringify(packageJson.name + '/react.js')};
assert.strictEqual(LocalizationProvider, Legacy);
const fromConsumer = createRequire(import.meta.url);
const fromPackage = createRequire(fromConsumer.resolve(${JSON.stringify(packageJson.name)}));
for (const dependency of ['vue', 'svelte']) {
    assert.throws(() => fromPackage.resolve(dependency), { code: 'MODULE_NOT_FOUND' });
}
for (const dependency of ['react', 'react-dom']) {
    assert.equal(realpathSync(fromConsumer.resolve(dependency)), realpathSync(fromPackage.resolve(dependency)));
}
const reactTypes = fromPackage('@types/react/package.json');
assert.match(reactTypes.version, /^19\\./);
const Probe = () => {
    const value = useLocalization();
    return React.createElement('p', null, value ? value.locale + ':' + value.loading + ':' + value.t('hello') : 'outside');
};
assert.equal(renderToString(React.createElement(Probe)), '<p>outside</p>');
assert.equal(renderToString(React.createElement(LocalizationProvider, null, React.createElement(Probe))), '<p>en:true:hello</p>');
const LaravelProbe = () => {
    const localization = useTranslation();
    return React.createElement('p', null, localization.locale + ':' + localization.__('hello'));
};
assert.equal(renderToString(React.createElement(LaravelLocalizationProvider, {
    localization: { locale: 'en', version: 'v1', translations: { hello: 'Hello' } },
}, React.createElement(LaravelProbe))), '<p>en:Hello</p>');
`);
    run(process.execPath, ['ssr.mjs']);

    await fs.mkdir(path.join(consumer, 'lang', 'en'), { recursive: true });
    await fs.writeFile(path.join(consumer, 'lang', 'en.json'), '{"json.only":"Kept"}');
    await fs.writeFile(path.join(consumer, 'lang', 'en', 'messages.php'), "<?php return ['hello' => 'Hello'];");
    const bin = path.join(installed, packageJson.bin['laravel-localeinator']);
    assert.match(await fs.readFile(bin, 'utf8'), /^#!\/usr\/bin\/env node/);
    npm(['exec', '--offline', '--', 'laravel-localeinator']);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(consumer, 'lang', 'en.json'), 'utf8')), {
        'json.only': 'Kept', messages: { hello: 'Hello' },
    });

    const esbuild = await import(pathToFileURL(path.join(consumer, 'node_modules/esbuild/lib/main.js')).href);
    const bundle = await esbuild.build({
        absWorkingDir: consumer, bundle: true, platform: 'browser', format: 'iife',
        globalName: 'LocaleinatorConsumer', write: false, metafile: true,
        stdin: { resolveDir: consumer, sourcefile: 'browser-consumer.js', contents: `
import React, { act } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import axios from 'axios';
import { LocalizationProvider, useLocalization } from ${JSON.stringify(packageJson.name)};
import { LocalizationProvider as LegacyJS } from ${JSON.stringify(packageJson.name + '/src/context/LocalizationContext.js')};
import { LocalizationProvider as LegacyJSX } from ${JSON.stringify(packageJson.name + '/src/context/LocalizationContext.jsx')};
import { LaravelLocalizationProvider, useTranslation } from ${JSON.stringify(packageJson.name + '/react.js')};
import { createLocalizationStore } from ${JSON.stringify(packageJson.name + '/core.js')};
const originalAxiosGet = axios.get;
export async function smoke() {
    if (LocalizationProvider !== LegacyJS || LocalizationProvider !== LegacyJSX) throw new Error('Duplicate provider context');
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    axios.get = async url => ({ data: url.endsWith('available-locales') ? ['en', 'da'] : { hello: url.endsWith('/da') ? 'Hej' : 'Hello' } });
    let value;
    const Probe = () => { value = useLocalization(); return React.createElement('p', null, value.t('hello')); };
    const root = createRoot(document.getElementById('root'));
    try {
        await act(async () => root.render(React.createElement(LocalizationProvider, null, React.createElement(Probe))));
        if (value.t('hello') !== 'Hello' || value.loading) throw new Error('Browser load failed');
        await act(async () => { await value.switchLocale('da'); });
        if (value.t('hello') !== 'Hej' || value.locale !== 'da') throw new Error('Browser switch failed');
    } finally { await act(async () => root.unmount()); }
    const target = document.getElementById('root');
    target.innerHTML = '<p>en:Hello</p>';
    let update;
    let updateChildState;
    const commits = [];
    const LaravelProbe = ({ revision }) => {
        const localization = useTranslation();
        value = localization;
        const [childState, setChildState] = React.useState(0);
        updateChildState = setChildState;
        React.useLayoutEffect(() => {
            commits.push({ revision, locale: localization.locale, text: localization.__('hello'), childState });
        });
        return React.createElement('p', null, localization.locale + ':' + localization.__('hello'));
    };
    const App = () => {
        const [page, setPage] = React.useState({
            revision: 0, localization: { locale: 'en', version: 'v1', translations: { hello: 'Hello' } },
        });
        update = setPage;
        return React.createElement(LaravelLocalizationProvider, { localization: page.localization },
            React.createElement(LaravelProbe, { revision: page.revision }));
    };
    const expectRevision = (revision, locale, text) => {
        const observed = commits.filter(commit => commit.revision === revision);
        if (!observed.length || observed.some(commit => commit.locale !== locale || commit.text !== text || commit.childState !== 7)) {
            throw new Error('React authoritative first child commit/state failed: ' + JSON.stringify(observed));
        }
    };
    const errors = [];
    let hydrated;
    try {
        await act(async () => { hydrated = hydrateRoot(target, React.createElement(React.StrictMode, null, React.createElement(App)), {
            onRecoverableError: error => errors.push(error),
        }); });
        if (errors.length || target.textContent !== 'en:Hello') throw new Error('React authoritative hydration failed');
        await act(async () => updateChildState(7));
        await act(async () => update({
            revision: 1, localization: { locale: 'da', version: 'v2', translations: { hello: 'Hej' } },
        }));
        expectRevision(1, 'da', 'Hej');
        if (target.textContent !== 'da:Hej') throw new Error('React authoritative prop update failed');
        await act(async () => update({
            revision: 2, localization: { locale: 'da', version: 'v3', translations: { hello: 'Goddag' } },
        }));
        expectRevision(2, 'da', 'Goddag');
        if (target.textContent !== 'da:Goddag') throw new Error('React authoritative same-locale version update failed');
    } finally { if (hydrated) await act(async () => hydrated.unmount()); }

    target.innerHTML = '<!--$--><p>en:Hello</p><!--/$-->';
    const serverParagraph = target.querySelector('p');
    const store = createLocalizationStore({ locale: 'en', version: 'en-v1', translations: { hello: 'Hello' } });
    const hydrationCommits = [];
    const hydrationErrors = [];
    const hydrationWarnings = [];
    let ready = false;
    let attempts = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const HydrationProbe = () => {
        const localization = useTranslation();
        const text = localization.locale + ':' + localization.__('hello');
        React.useLayoutEffect(() => { hydrationCommits.push(text); });
        return React.createElement('p', null, text);
    };
    const Deferred = () => {
        if (!ready) { attempts++; throw gate; }
        return React.createElement(HydrationProbe);
    };
    const UpdateSibling = () => {
        React.useEffect(() => {
            void store.update({ locale: 'da', version: 'da-v1', translations: { hello: 'Hej' } });
        }, []);
        return null;
    };
    const deferredApp = React.createElement(LaravelLocalizationProvider, { store },
        React.createElement(UpdateSibling),
        React.createElement(React.Suspense, { fallback: 'pending' }, React.createElement(Deferred)));
    const originalConsoleError = console.error;
    console.error = (...args) => { hydrationWarnings.push(args); };
    let deferredRoot;
    try {
        await act(async () => {
            deferredRoot = hydrateRoot(target, deferredApp, { onRecoverableError: error => hydrationErrors.push(error) });
        });
        if (!attempts || store.getSnapshot().locale !== 'da' || store.getServerSnapshot().locale !== 'en') {
            throw new Error('React delayed hydration did not preserve distinct server and live snapshots');
        }
        if (hydrationCommits.length || target.textContent !== 'en:Hello') {
            throw new Error('React delayed boundary did not retain its uncommitted server markup');
        }
        await act(async () => { ready = true; release(); });
        if (hydrationErrors.length || hydrationWarnings.length) throw new Error('React delayed hydration emitted errors or warnings');
        if (hydrationCommits[0] !== 'en:Hello' || hydrationCommits.at(-1) !== 'da:Hej') {
            throw new Error('React delayed hydration did not commit server then live translations: ' + JSON.stringify(hydrationCommits));
        }
        if (target.querySelector('p') !== serverParagraph || target.textContent !== 'da:Hej') {
            throw new Error('React delayed hydration replaced the server node or missed the live translation');
        }
    } finally {
        if (deferredRoot) await act(async () => deferredRoot.unmount());
        console.error = originalConsoleError;
        store.dispose();
    }
    axios.get = originalAxiosGet;
}
` },
    });
    assert.ok(!Object.keys(bundle.metafile.inputs).some(file => /php-parser|phpLangParser/.test(file)),
        'browser entry must not import the PHP parser');
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test', runScripts: 'outside-only' });
    const channels = [];
    dom.window.MessageChannel = class extends MessageChannel {
        constructor() { super(); channels.push(this); }
    };
    try {
        dom.window.eval(bundle.outputFiles[0].text);
        await dom.window.LocaleinatorConsumer.smoke();
    } finally {
        for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
        dom.window.close();
    }

    await fs.copyFile(path.join(repository, 'tests/consumer-types.tsx'), path.join(consumer, 'consumer.tsx'));
    await fs.copyFile(path.join(repository, 'tests/consumer-cli-types.ts'), path.join(consumer, 'cli.ts'));
    await fs.copyFile(path.join(repository, 'tests/consumer-react-types.tsx'), path.join(consumer, 'react.tsx'));
    const additional = await frameworkConsumers({
        temporaryRoot, archive: path.join(consumer, packed.filename), packageName: packageJson.name,
        npm, run, esbuild,
    });
    for (const compiler of compilers) {
        install(['typescript@' + compiler.trim()]);
        const tsc = path.join(consumer, 'node_modules/typescript/bin/tsc');
        assert.match(run(process.execPath, [tsc, '--version']), new RegExp(compiler.trim().replaceAll('.', '\\.')));
        for (const module of ['NodeNext', 'ESNext']) {
            await fs.writeFile(path.join(consumer, 'tsconfig.json'), JSON.stringify({
                compilerOptions: {
                    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true,
                    noEmit: true, skipLibCheck: false, target: 'ES2020', lib: ['ES2020', 'DOM'],
                    module, moduleResolution: module === 'NodeNext' ? 'NodeNext' : 'Bundler',
                    jsx: 'react-jsx', types: ['react'], verbatimModuleSyntax: true,
                },
                files: ['consumer.tsx', 'react.tsx'],
            }));
            run(process.execPath, [tsc, '--project', 'tsconfig.json']);
        }
        await fs.writeFile(path.join(consumer, 'tsconfig.cli.json'), JSON.stringify({
            compilerOptions: {
                strict: true, noEmit: true, skipLibCheck: false, target: 'ES2020', lib: ['ES2020'],
                module: 'NodeNext', moduleResolution: 'NodeNext', types: [],
            },
            files: ['cli.ts'],
        }));
        run(process.execPath, [tsc, '--project', 'tsconfig.cli.json']);
        for (const fixture of additional) {
            for (const module of ['NodeNext', 'ESNext']) {
                await fs.writeFile(path.join(fixture.directory, 'tsconfig.json'), JSON.stringify({
                    compilerOptions: {
                        strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true,
                        noEmit: true, skipLibCheck: false, target: 'ES2020', lib: ['ES2020', 'DOM'],
                        module, moduleResolution: module === 'NodeNext' ? 'NodeNext' : 'Bundler', types: [],
                    },
                    files: ['types.ts'],
                }));
                run(process.execPath, [tsc, '--project', 'tsconfig.json'], fixture.directory);
                if (fixture.forbidFrameworkTypes) {
                    const files = run(process.execPath, [tsc, '--project', 'tsconfig.json', '--listFilesOnly'], fixture.directory);
                    assert.doesNotMatch(files.replaceAll('\\', '/'), /node_modules\/(?:@types\/react|vue|svelte)\//);
                }
            }
        }
        console.log('Isolated declarations passed with TypeScript ' + compiler.trim());
    }
    console.log('Packed core, React ' + reactVersion + ', Vue 3.5.48, Svelte 5.63.0, CLI and TypeScript consumers passed');
} finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true });
}
