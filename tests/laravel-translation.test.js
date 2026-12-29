import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translate } from '../src/helper/translate.js';
import { translateLaravel, chooseLaravel } from '../dist/src/laravel/translator.js';
import { getLaravelPluralIndex } from '../dist/src/laravel/pluralRules.js';

// Shared fixtures are checked against the pinned real Illuminate installation by
// scripts/verify-laravel-parity.php; PHP is not needed for normal npm tests.
const parity = JSON.parse(readFileSync(new URL('./fixtures/laravel-translation.json', import.meta.url), 'utf8'));
const { counts, pluralIndexes } = parity;

test('Laravel locale rules match PHP fixtures for every distinct plural-rule family', () => {
    for (const [locale, indexes] of Object.entries(pluralIndexes)) {
        counts.forEach((count, index) => {
            assert.equal(getLaravelPluralIndex(locale, count), indexes[index], locale + ':' + count);
        });
    }
});

test('Laravel choice matches explicit selectors, negative counts and whitespace from PHP', () => {
    const fixtures = parity.choices;
    for (const [line, count, locale, expected] of fixtures) {
        assert.equal(chooseLaravel({ message: line }, {}, 'message', count, {}, locale), expected);
    }
});

test('Laravel replacements preserve casing, longest literal keys and nonrecursive substitution', () => {
    const fixtures = parity.replacements;
    for (const [line, replacements, expected] of fixtures) {
        assert.equal(translateLaravel({ message: line }, {}, 'message', replacements), expected);
    }
});

test('Laravel13 choice defaults count only when its replacement is missing or null', () => {
    const dictionary = { apples: 'one|:count apples' };
    for (const [replacements, expected] of parity.choiceReplacements) {
        assert.equal(chooseLaravel(dictionary, {}, 'apples', 3, replacements), expected);
    }
    const original = Object.freeze({ count: null, name: 'Ada' });
    chooseLaravel(dictionary, {}, 'apples', 3, original);
    assert.deepEqual(original, { count: null, name: 'Ada' });
});

test('string bundles resolve literal and mixed dotted keys with fallback-locale grammar', () => {
    const current = {
        'messages.welcome': 'Literal :Name',
        messages: { welcome: 'Nested', empty: '', 'key.with.dots': 'Mixed' },
        wrong: 42,
    };
    const fallback = { wrong: 'Recovered', messages: { second: 'Secondary' }, apples: 'one|few|many' };
    assert.equal(translateLaravel(current, fallback, 'messages.welcome', { name: 'Ada' }), 'Literal Ada');
    assert.equal(translateLaravel(current, fallback, 'messages.key.with.dots'), 'Mixed');
    assert.equal(translateLaravel(current, fallback, 'messages.second'), 'Secondary');
    assert.equal(translateLaravel(current, fallback, 'wrong'), 'Recovered');
    assert.equal(translateLaravel(current, fallback, 'messages.empty'), '');
    assert.equal(translateLaravel(current, fallback, 'missing :Name', { name: 'Ada' }), 'missing Ada');
    assert.equal(translateLaravel(Object.create({ secret: 'private' }), {}, 'secret'), 'secret');
    const russian = { apples: 'one|few|many' };
    for (const [count, expected] of [[1, 'one'], [2, 'few'], [5, 'many']]) {
        assert.equal(chooseLaravel(russian, {}, 'apples', count, {}, 'ru'), expected);
        assert.equal(chooseLaravel(current, fallback, 'apples', count, {}, 'en', 'ru'), expected);
    }
    assert.equal(chooseLaravel({ apples: 'one|few|many' }, fallback, 'apples', 5, {}, 'en', 'ru'), 'few');
});

test('Laravel serializable API rejects unsupported replacement values and unsafe counts', () => {
    for (const replacement of [undefined, {}, [], () => {}, Symbol('value'), Infinity, NaN]) {
        assert.throws(() => translateLaravel({}, {}, 'key', { name: replacement }), TypeError);
    }
    for (const replacements of [null, [], 'Ada', 1]) {
        assert.throws(() => translateLaravel({}, {}, 'key', replacements), TypeError);
    }
    for (const count of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '2']) {
        assert.throws(() => chooseLaravel({}, {}, 'key', count), RangeError);
    }
});

test('the legacy t policy retains its scalar shorthand, case sensitivity and selector fallback', t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const dictionary = { hello: ':name / :Name / :NAME', total: '{0} zero|{2} two', count: 'one|:count things' };
    assert.equal(translate(dictionary, {}, 'hello', 'Ada'), 'Ada / Ada / Ada');
    assert.equal(translate(dictionary, {}, 'hello', { name: 'Ada' }), 'Ada / :Name / :NAME');
    assert.equal(warnings.mock.callCount(), 2);
    assert.equal(translate(dictionary, {}, 'total', 3), 'two');
    assert.equal(translate(dictionary, {}, 'count', 5, 2), '5 things');
});

