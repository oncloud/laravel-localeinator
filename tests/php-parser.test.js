import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = fileURLToPath(new URL('../bin/parse-translations.js', import.meta.url));
const fixture = t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localeinator-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (name, value) => {
        const target = path.join(dir, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, value);
    };
    const run = () => spawnSync(process.execPath, [cli, dir], { encoding: 'utf8' });
    return { dir, write, run, read: name => fs.readFileSync(path.join(dir, name), 'utf8') };
};

test('CLI preserves JSON-only translations and reads nested static PHP groups deterministically', t => {
    const { write, run, read, dir } = fixture(t);
    write('en.json', JSON.stringify({ 'Hello.world': 'JSON only', messages: { obsolete: 'old' } }));
    write('fr.json', JSON.stringify({ greeting: 'Salut' }));
    write('en/messages.php', "<?php return ['title' => 'Welcome', 'nested' => ['child' => 'Text'], 'list' => ['one', 'two'], 'empty' => '', '__proto__' => 'safe', 'concat' => 'a' . 'b', 'number' => -2, 'octal' => 012, 'separated' => 1_000, 'hex' => 0xFF, 'binary' => 0b10, 'active' => true, 'none' => null];");
    write('en/sub.dir/foo.bar.php', "<?php declare(strict_types=1); return ['key' => 'value'];");
    write('en/ignore.txt', 'not PHP');
    write('vendor/demo/en.php', "<?php return ['ignored' => 'yes'];");
    let result = run();
    assert.equal(result.status, 0, result.stderr);
    const first = read('en.json');
    const data = JSON.parse(first);
    assert.equal(data['Hello.world'], 'JSON only');
    assert.equal(data.messages.title, 'Welcome');
    assert.deepEqual(data.messages.nested, { child: 'Text' });
    assert.deepEqual(data.messages.list, ['one', 'two']);
    assert.equal(data.messages.empty, '');
    assert.equal(data.messages.__proto__, 'safe');
    assert.equal(data.messages.concat, 'ab');
    assert.equal(data.messages.number, -2);
    assert.equal(data.messages.octal, 10);
    assert.equal(data.messages.separated, 1000);
    assert.equal(data.messages.hex, 255);
    assert.equal(data.messages.binary, 2);
    assert.equal(data.messages.active, true);
    assert.equal(data.messages.none, null);
    assert.equal(data.messages.obsolete, undefined);
    assert.equal(data['sub.dir']['foo.bar'].key, 'value');
    assert.equal(data.ignore, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'vendor.json')), false);
    assert.equal(read('fr.json'), '{"greeting":"Salut"}');
    result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read('en.json'), first);
    write('en/messages.php', "<?php return ['title' => 'Updated'];");
    result = run();
    assert.equal(result.status, 0, result.stderr);
    const updated = JSON.parse(read('en.json'));
    assert.equal(updated['Hello.world'], 'JSON only');
    assert.deepEqual(updated.messages, { title: 'Updated' });
});

test('unsupported PHP or invalid JSON causes a nonzero exit before overwriting any locale', t => {
    const { write, run, read } = fixture(t);
    const original = '{"keep":"original"}';
    write('en.json', original);
    write('en/messages.php', "<?php return ['hello' => 'Hello'];");
    write('fr/messages.php', "<?php return ['key' => getenv('SECRET')];");
    let result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fr\/messages\.php/);
    assert.equal(read('en.json'), original);
    write('fr/messages.php', "<?php return ['key' => 'Salut'];");
    write('fr.json', '{invalid json');
    result = run();
    assert.notEqual(result.status, 0);
    assert.equal(read('en.json'), original);
});

test('CLI follows shared symlinked groups and locale directories but rejects cycles before writes', t => {
    const { dir, write, run, read } = fixture(t);
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'localeinator-shared-'));
    t.after(() => fs.rmSync(shared, { recursive: true, force: true }));
    fs.mkdirSync(path.join(shared, 'groups'));
    fs.mkdirSync(path.join(shared, 'da'));
    fs.writeFileSync(path.join(shared, 'groups', 'common.php'), "<?php return ['welcome' => 'Welcome'];");
    fs.writeFileSync(path.join(shared, 'da', 'messages.php'), "<?php return ['hello' => 'Hej'];");
    write('en/base.php', "<?php return ['hello' => 'Hello'];");
    fs.symlinkSync(path.join(shared, 'groups', 'common.php'), path.join(dir, 'en', 'linked.php'));
    fs.symlinkSync(path.join(shared, 'groups'), path.join(dir, 'en', 'shared'), 'dir');
    fs.symlinkSync(path.join(shared, 'da'), path.join(dir, 'da'), 'dir');
    let result = run();
    assert.equal(result.status, 0, result.stderr);
    const english = read('en.json');
    const danish = read('da.json');
    assert.equal(JSON.parse(english).linked.welcome, 'Welcome');
    assert.equal(JSON.parse(english).shared.common.welcome, 'Welcome');
    assert.equal(JSON.parse(danish).messages.hello, 'Hej');
    fs.symlinkSync(path.join(dir, 'en'), path.join(dir, 'en', 'cycle'), 'dir');
    fs.writeFileSync(path.join(shared, 'da', 'messages.php'), "<?php return ['hello' => 'Hejsa'];");
    result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Cyclic translation directory/);
    assert.equal(read('en.json'), english);
    assert.equal(read('da.json'), danish);
});

const unsupportedPhp = [
    ['function call', "return ['value' => getenv('SECRET')];"],
    ['variable', "return ['value' => $value];"],
    ['interpolation', 'return ["value" => "Hello $name"];'],
    ['array reference', "return ['value' => &$value];"],
    ['array unpacking', "return [...['one', 'two']];"],
    ['floating point key', "return [1.5 => 'value'];"],
    ['boolean key', "return [true => 'value'];"],
    ['null key', "return [null => 'value'];"],
    ['unsafe integer', "return ['value' => 9007199254740993];"],
    ['unsafe integer key', "return [9007199254740993 => 'value'];"],
    ['arithmetic', "return ['value' => 1 + 2];"],
    ['non-array return', "return 'value';"],
    ['additional statement', "echo 'side effect'; return ['value' => 'text'];"],
    ['multiple returns', "return ['value' => 'first']; return ['value' => 'second'];"],
    ['unsupported declaration', "declare(ticks=1); return ['value' => 'text'];"],
    ['malformed syntax', "return ['value' => ;"],
];

test('unsupported PHP shapes fail before changing any locale output', async t => {
    for (const [description, php] of unsupportedPhp) {
        await t.test(description, t => {
            const { write, run, read } = fixture(t);
            const english = '{"keep":"English original"}';
            const french = '{"keep":"French original"}';
            write('en.json', english);
            write('fr.json', french);
            write('en/messages.php', "<?php return ['valid' => 'Updated'];");
            write('fr/messages.php', '<?php ' + php);

            const result = run();
            assert.notEqual(result.status, 0, 'unsupported PHP must fail');
            assert.match(result.stderr, /fr[/\\]messages\.php/);
            assert.equal(read('en.json'), english);
            assert.equal(read('fr.json'), french);
        });
    }
});

test('non-object existing JSON fails before changing any locale output', async t => {
    for (const value of ['null', '[]', '"text"', '42', 'true']) {
        await t.test(value, t => {
            const { write, run, read } = fixture(t);
            const original = '{"keep":"original"}';
            write('en.json', original);
            write('en/messages.php', "<?php return ['value' => 'Updated'];");
            write('fr.json', value);
            write('fr/messages.php', "<?php return ['value' => 'Salut'];");

            const result = run();
            assert.notEqual(result.status, 0);
            assert.match(result.stderr, /fr\.json/);
            assert.equal(read('en.json'), original);
            assert.equal(read('fr.json'), value);
        });
    }
});
