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
