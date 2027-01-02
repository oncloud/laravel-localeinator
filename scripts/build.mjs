import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));
rmSync(new URL('../dist/', import.meta.url), { recursive: true, force: true });
for (const project of ['tsconfig.runtime.json', 'tsconfig.cli.json']) {
    const result = spawnSync(process.execPath, [compiler, '-p', project], { cwd: root, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}

// Keep every pre-TypeScript entrypoint and one shared instance of each module.
const aliases = {
    'index': './dist/index.js',
    'core': './dist/core.js',
    'react': './dist/react.js',
    'vue': './dist/vue.js',
    'svelte': './dist/svelte.js',
    'src/context/LocalizationContext': '../../dist/src/context/LocalizationContext.js',
    'src/helper/translate': '../../dist/src/helper/translate.js',
    'src/helper/localeLoader': '../../dist/src/helper/localeLoader.js',
    'src/helper/phpLangParser': '../../dist/src/helper/phpLangParser.js',
};
for (const [file, target] of Object.entries(aliases)) {
    for (const extension of ['js', 'd.ts']) {
        writeFileSync(new URL(`../${file}.${extension}`, import.meta.url), `export * from '${target}';\n`);
    }
}
const cli = new URL('../bin/parse-translations.js', import.meta.url);
writeFileSync(cli, "#!/usr/bin/env node\nimport '../dist/bin/parse-translations.js';\n");
chmodSync(cli, 0o755);
