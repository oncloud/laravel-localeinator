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
    const run = (...args) => spawnSync(process.execPath, [cli, dir, ...args], { encoding: 'utf8' });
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

const malformedNumericLiterals = [
    '08', '09', '0_8', '0_9',
    '1_', '1__2', '1_.0', '1._0', '.1_',
    '1e_2', '1_e2', '1e2_', '1e+_2', '1e-_2',
    '0xFF_', '0x_FF', '0xG',
    '0b10_', '0b_10', '0b2',
    '0o77_', '0o_77', '0o8',
];

test('malformed PHP numeric spellings fail before JSON or type output is changed', async t => {
    for (const literal of malformedNumericLiterals) {
        await t.test(literal, t => {
            const { dir, write, read, run } = fixture(t);
            const english = '{"keep":"English original"}';
            const french = '{"keep":"French original"}';
            const declaration = 'export type TranslationKey = "previous";\n';
            write('en.json', english);
            write('fr.json', french);
            write('translations.d.ts', declaration);
            write('en/messages.php', "<?php return ['valid' => 'Updated'];");
            write('fr/messages.php', "<?php return ['value' => " + literal + '];');

            for (const args of [[], ['--types', path.join(dir, 'translations.d.ts')]]) {
                const result = run(...args);
                assert.notEqual(result.status, 0, 'malformed PHP numeric literal must fail: ' + literal);
                assert.match(result.stderr, /fr[/\\]messages\.php/);
                assert.equal(read('en.json'), english);
                assert.equal(read('fr.json'), french);
                assert.equal(read('translations.d.ts'), declaration);
            }
        });
    }
});

// Expected values were checked against native PHP 8.4.10. In particular, a
// leading-zero integer is octal, but 08.0 and 09e1 are decimal floating literals.
const validNumericLiterals = [
    ['zero', '0', 0],
    ['decimal', '1234', 1234],
    ['decimal_separators', '1_234_567', 1234567],
    ['legacy_octal_zero', '00', 0],
    ['legacy_octal', '0123', 83],
    ['legacy_octal_separators', '01_23', 83],
    ['legacy_octal_initial_separator', '0_123', 83],
    ['octal', '0o123', 83],
    ['octal_upper', '0O1_2_3', 83],
    ['hex', '0xF_F', 255],
    ['hex_upper', '0Xf_F', 255],
    ['binary', '0b1_0_1', 5],
    ['binary_upper', '0B1_0_1', 5],
    ['fraction', '.5', 0.5],
    ['trailing_dot', '1.', 1],
    ['decimal_fraction', '1.25', 1.25],
    ['fraction_separators', '1_234.5_6', 1234.56],
    ['float_leading_zero', '08.0', 8],
    ['float_legacy_shape', '012.5', 12.5],
    ['float_leading_separator', '0_8.0', 8],
    ['exponent', '1e3', 1000],
    ['exponent_upper', '7E-10', 7e-10],
    ['exponent_plus', '1e+2', 100],
    ['exponent_trailing_dot', '1.e2', 100],
    ['exponent_leading_zero', '09e1', 90],
    ['exponent_separators', '1_0.2_5e+1_0', 102500000000],
    ['negative', '-0o1_0', -8],
    ['positive', '+0xA', 10],
];

const nativePhpVersion = Number(spawnSync('php', ['-r', 'echo PHP_VERSION_ID;'], { encoding: 'utf8' }).stdout);
const assertNativePhp = (file, expected) => {
    if (!(nativePhpVersion >= 80300)) return;
    // The test fixture contains only the static literal table above/below.
    // The npm exporter itself never executes PHP input.
    const result = spawnSync('php', ['-r', 'echo json_encode(require $argv[1], JSON_THROW_ON_ERROR);', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected, 'native PHP 8.3+ reference');
};

test('valid PHP integer, separator, fraction and exponent forms match native PHP values', t => {
    const { dir, write, read, run } = fixture(t);
    const expected = Object.fromEntries(validNumericLiterals.map(([name, , value]) => [name, value]));
    write('en/numbers.php', '<?php return [' + validNumericLiterals.map(([name, literal]) => JSON.stringify(name) + ' => ' + literal).join(', ') + '];');
    assertNativePhp(path.join(dir, 'en/numbers.php'), expected);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(read('en.json')).numbers, expected);
});

// PHP 8.3 changed append-after-negative-key semantics. The first integer key
// establishes the next index even when string keys were inserted before it.
const appendCases = [
    ['negative', "[-5 => 'first', 'second']", { '-5': 'first', '-4': 'second' }],
    ['strings_first', "['name' => 'text', -5 => 'first', 'second']", { name: 'text', '-5': 'first', '-4': 'second' }],
    ['lower_negative', "[-5 => 'first', -10 => 'lower', 'second']", { '-5': 'first', '-10': 'lower', '-4': 'second' }],
    ['numeric_string', "['-5' => 'first', 'second']", { '-5': 'first', '-4': 'second' }],
    ['leading_zero_string', "['-05' => 'literal', 'second']", { '-05': 'literal', 0: 'second' }],
    ['negative_zero_string', "['-0' => 'literal', 'second']", { '-0': 'literal', 0: 'second' }],
    ['plus_string', "['+5' => 'literal', -5 => 'first', 'second']", { '+5': 'literal', '-5': 'first', '-4': 'second' }],
    ['positive_then_negative', "[-5 => 'first', 0 => 'zero', -2 => 'later', 'next']", { '-5': 'first', 0: 'zero', '-2': 'later', 1: 'next' }],
    ['implicit_first', "['first', -5 => 'negative', 'second']", { 0: 'first', '-5': 'negative', 1: 'second' }],
    ['cross_zero', "[-1 => 'negative', 'first', 'second']", { '-1': 'negative', 0: 'first', 1: 'second' }],
    ['greater_integer', "[-5 => 'first', 2 => 'two', 'next']", { '-5': 'first', 2: 'two', 3: 'next' }],
    ['overwritten_negative', "[-5 => 'old', -5 => 'new', 'next']", { '-5': 'new', '-4': 'next' }],
];

test('export and generated keys follow PHP 8.3+ negative array append semantics', t => {
    const { dir, write, read, run } = fixture(t);
    const expected = Object.fromEntries(appendCases.map(([name, , value]) => [name, value]));
    write('en/append.php', '<?php return [' + appendCases.map(([name, source]) => JSON.stringify(name) + ' => ' + source).join(', ') + '];');
    assertNativePhp(path.join(dir, 'en/append.php'), expected);
    let result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(read('en.json')).append, expected);

    result = run('--types', path.join(dir, 'translations.d.ts'));
    assert.equal(result.status, 0, result.stderr);
    const declaration = read('translations.d.ts');
    for (const [name, values] of Object.entries(expected)) {
        for (const key of Object.keys(values)) {
            assert.ok(declaration.includes(JSON.stringify('append.' + name + '.' + key)), name + ' key ' + key);
        }
    }
    assert.equal(declaration.includes('"append.negative.0"'), false);
    assert.equal(declaration.includes('"append.numeric_string.0"'), false);
});
