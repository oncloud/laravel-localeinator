#!/usr/bin/env node
import { generateTranslationTypes, main } from '../src/helper/phpLangParser.js';
import type { TranslationTypeOptions } from '../src/helper/phpLangParser.js';

const usage = `Usage: laravel-localeinator [lang-path]
       laravel-localeinator [lang-path] --types output.d.ts [--groups common,auth] [--json-keys '[]']

Without --types, export static PHP groups into locale JSON files.
With --types, generate TranslationKey and TranslationLocale unions without changing locale files.
--groups filters PHP groups only. JSON keys remain included unless --json-keys selects them.
--json-keys accepts a comma-separated list or a JSON array of exact keys.`;

const parseList = (value: string): string[] => {
    if (value.startsWith('[')) {
        const parsed: unknown = JSON.parse(value);
        if (!Array.isArray(parsed) || !parsed.every((item: unknown) => typeof item === 'string')) {
            throw new Error('Expected a JSON array of translation keys');
        }
        return parsed;
    }
    return value.split(',').map(item => item.trim()).filter(Boolean);
};

const run = (): void => {
    const args = process.argv.slice(2);
    let langPath = 'lang';
    let hasPath = false;
    let outputFile: string | undefined;
    const options: TranslationTypeOptions = {};

    for (let index = 0; index < args.length; index++) {
        const argument = args[index];
        if (argument === undefined) continue;
        if (argument === '--help' || argument === '-h') {
            console.log(usage);
            return;
        }
        if (argument === '--types' || argument === '--groups' || argument === '--json-keys') {
            const value = args[++index];
            if (!value || value.startsWith('--')) throw new Error('Missing value for ' + argument);
            if (argument === '--types') outputFile = value;
            else if (argument === '--groups') options.groups = parseList(value);
            else options.jsonKeys = parseList(value);
        } else if (argument.startsWith('--')) {
            throw new Error('Unknown option: ' + argument);
        } else if (!hasPath) {
            langPath = argument || 'lang';
            hasPath = true;
        }
    }

    if (outputFile !== undefined) {
        generateTranslationTypes(langPath, outputFile, options);
    } else {
        if (options.groups !== undefined || options.jsonKeys !== undefined) {
            throw new Error('--groups and --json-keys require --types');
        }
        main(langPath);
    }
};

run();
