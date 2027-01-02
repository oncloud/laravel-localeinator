import test from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../src/helper/translate.js';

test('preserves empty strings and resolves dotted JSON keys, nested keys and fallback keys', () => {
    const current = { 'Hello.world': 'Literal', Hello: { world: 'Nested' }, group: { title: '' }, bad: null, wrong: 42 };
    const fallback = { group: { title: 'Fallback', second: 'Secondary' }, bad: 'Recovered', wrong: 'String' };
    assert.equal(translate(current, fallback, 'Hello.world'), 'Literal');
    assert.equal(translate(current, fallback, 'Hello.world.other'), 'Hello.world.other');
    assert.equal(translate(current, fallback, 'group.title'), '');
    assert.equal(translate(current, fallback, 'group.second'), 'Secondary');
    assert.equal(translate(current, fallback, 'bad'), 'Recovered');
    assert.equal(translate(current, fallback, 'wrong'), 'String');
    assert.equal(translate(current, fallback, 'missing'), 'missing');
    assert.equal(translate({ 'sub.dir': { 'foo.bar': { key: 'Value' } } }, {}, 'sub.dir.foo.bar.key'), 'Value');
    assert.equal(translate({ items: ['One', 'Two'] }, {}, 'items.1'), 'Two');
    assert.equal(translate(Object.create({ secret: 'private' }), {}, 'secret'), 'secret');
});

test('named and scalar replacement, zero count and explicit ranges', () => {
    const messages = { welcome: 'Welcome :name!', total: 'One item|:count items', people: '{0} Nobody|{1} One person|[2,*] :count people', item: ':name: :count' };
    const t = (...args) => translate(messages, {}, ...args);
    assert.equal(t('welcome', 'Jo'), 'Welcome Jo!');
    assert.equal(t('welcome', { name: 'Jo' }), 'Welcome Jo!');
    assert.equal(t('welcome', { name: 0 }), 'Welcome 0!');
    assert.equal(t('total', 0), '0 items');
    assert.equal(t('total', 1), 'One item');
    assert.equal(t('total', 5), '5 items');
    assert.equal(t('total', 5, 2), '5 items');
    assert.equal(t('people', 0), 'Nobody');
    assert.equal(t('people', 1), 'One person');
    assert.equal(t('people', 5), '5 people');
    assert.equal(t('item', { name: 'Jo' }, 0), 'Jo: 0');
    assert.equal(t('item', 'Jo', 2), 'Jo: 2');
    assert.equal(t('welcome', null), 'Welcome :name!');
});
