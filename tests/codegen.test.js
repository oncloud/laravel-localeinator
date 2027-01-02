import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = fileURLToPath(new URL('../bin/parse-translations.js', import.meta.url));
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));
const fixture = t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localeinator-codegen-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (name, value) => {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, value);
    };
    return {
        dir, write,
        read: name => fs.readFileSync(path.join(dir, name), 'utf8'),
        run: (...args) => spawnSync(process.execPath, [cli, dir, ...args], { encoding: 'utf8' }),
    };
};

test('default export accepts literal nowdoc without evaluating dollar signs', t => {
    const { write, run, read } = fixture(t);
    write('en/messages.php', "<?php return ['body' => <<<'COPY'\nHello $name\nLiteral :count text\nCOPY\n];");
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(read('en.json')).messages.body, 'Hello $name\nLiteral :count text');
});

test('codegen creates usable unions from PHP, dotted JSON and JSON-only locales without exporting JSON', t => {
    const { dir, write, read, run } = fixture(t);
    const english = JSON.stringify({ 'Hello.world': 'Literal', 'quoted"key': 'Quoted', messages: { obsolete: 'Old' } });
    const french = JSON.stringify({ 'French only': 'Bonjour' });
    write('en.json', english);
    write('fr.json', french);
    write('en/messages.php', "<?php return ['title' => 'Title', 'nested' => ['child' => 'Child'], 'empty' => '', 'list' => ['one', 'two'], 'number' => 42];");
    const output = path.join(dir, 'types', 'translations.d.ts');
    let result = run('--types', output);
    assert.equal(result.status, 0, result.stderr);
    const first = read('types/translations.d.ts');
    assert.match(first, /"messages\.title"/);
    assert.match(first, /"messages\.nested\.child"/);
    assert.match(first, /"messages\.list\.0"/);
    assert.match(first, /"messages\.empty"/);
    assert.match(first, /"Hello\.world"/);
    assert.match(first, /"French only"/);
    assert.match(first, /"quoted\\"key"/);
    assert.doesNotMatch(first, /obsolete|messages\.number/);
    assert.equal(read('en.json'), english);
    assert.equal(read('fr.json'), french);

    write('types/consumer.ts', `import type { TranslationKey, TranslationLocale } from './translations.js';
const title: TranslationKey = 'messages.title';
const json: TranslationKey = 'quoted"key';
const french: TranslationLocale = 'fr';
// @ts-expect-error Unknown keys are outside the generated snapshot.
const missing: TranslationKey = 'does.not.exist';
// @ts-expect-error Unknown locales are outside the generated snapshot.
const unknown: TranslationLocale = 'zz';
void [title, json, french, missing, unknown];
`);
    result = spawnSync(process.execPath, [compiler, '--ignoreConfig', '--noEmit', '--strict', '--module', 'NodeNext', '--target', 'ES2022', path.join(dir, 'types/consumer.ts')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    result = run('--types', output);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read('types/translations.d.ts'), first);
});

test('public group and exact JSON filters remain independent, including JSON keys containing commas', t => {
    const { dir, write, read, run } = fixture(t);
    write('en/common.php', "<?php return ['hello' => 'Hello'];");
    write('en/private.php', "<?php return ['secret' => getenv('SECRET')];");
    write('en.json', JSON.stringify({ 'Hello, :name!': 'Welcome', 'JSON-only': 'Other' }));
    const output = path.join(dir, 'translations.d.ts');
    let result = run('--types', output, '--groups', 'common');
    assert.equal(result.status, 0, result.stderr);
    assert.match(read('translations.d.ts'), /common\.hello/);
    assert.match(read('translations.d.ts'), /JSON-only/);
    assert.doesNotMatch(read('translations.d.ts'), /private\.secret/);
    result = run('--types', output, '--groups', 'common', '--json-keys', '["Hello, :name!"]');
    assert.equal(result.status, 0, result.stderr);
    assert.match(read('translations.d.ts'), /Hello, :name!/);
    assert.doesNotMatch(read('translations.d.ts'), /JSON-only/);
    result = run('--types', output, '--groups', 'common', '--json-keys', '[]');
    assert.equal(result.status, 0, result.stderr);
    assert.match(read('translations.d.ts'), /common\.hello/);
    assert.doesNotMatch(read('translations.d.ts'), /Hello, :name!|JSON-only/);
});

test('codegen validates all selected inputs before replacing a declaration or any locale file', t => {
    const { dir, write, read, run } = fixture(t);
    write('en/common.php', "<?php return ['hello' => 'Hello'];");
    write('fr/common.php', "<?php return ['hello' => getenv('SECRET')];");
    const original = 'export type TranslationKey = "previous";\n';
    write('translations.d.ts', original);
    write('en.json', '{"keep":"original"}');
    const result = run('--types', path.join(dir, 'translations.d.ts'));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fr[/\\]common\.php/);
    assert.equal(read('translations.d.ts'), original);
    assert.equal(read('en.json'), '{"keep":"original"}');
    assert.equal(fs.existsSync(path.join(dir, 'fr.json')), false);
});

test('type output replaces a symlink without changing its target', t => {
    const { dir, write, read, run } = fixture(t);
    write('en.json', '{"hello":"Hello"}');
    const output = path.join(dir, 'translations.d.ts');
    fs.symlinkSync(path.join(dir, 'en.json'), output);
    const result = run('--types', output);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read('en.json'), '{"hello":"Hello"}');
    assert.equal(fs.lstatSync(output).isSymbolicLink(), false);
    assert.match(read('translations.d.ts'), /export type TranslationKey/);
});

test('invalid type options fail without running the default exporter', t => {
    const { dir, write, read, run } = fixture(t);
    write('en/common.php', "<?php return ['hello' => 'Updated'];");
    write('en.json', '{"keep":"original"}');
    for (const args of [
        ['--groups', 'common'],
        ['--types'],
        ['--types', path.join(dir, 'en.json')],
        ['--types', path.join(dir, 'keys.d.ts'), '--json-keys', '[1]'],
    ]) {
        const result = run(...args);
        assert.notEqual(result.status, 0, args.join(' '));
        assert.equal(read('en.json'), '{"keep":"original"}');
    }
});
