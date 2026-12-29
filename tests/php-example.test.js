import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const phpAvailable = spawnSync('php', ['--version'], { encoding: 'utf8' }).status === 0;
const phpFiles = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
    return entry.isDirectory() ? phpFiles(file) : entry.name.endsWith('.php') ? [fileURLToPath(file)] : [];
});

test('optional Laravel examples pass PHP syntax checks', { skip: !phpAvailable }, () => {
    for (const file of phpFiles(new URL('examples/laravel/', root))) {
        const result = spawnSync('php', ['-l', file], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stdout + result.stderr);
    }
});

const autoload = process.env.LOCALEINATOR_LARAVEL_AUTOLOAD;
test('Laravel example uses real Illuminate request/session/cache/translation components', {
    skip: !phpAvailable || !autoload,
}, () => {
    const fixture = fileURLToPath(new URL('tests/php/localization-service.php', root));
    const result = spawnSync('php', [fixture, autoload], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'passed');
    assert.ok(report.checks >= 20);
});
