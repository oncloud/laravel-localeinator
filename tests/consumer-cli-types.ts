import { main } from '@mcmuffindk/laravel-localeinator/src/helper/phpLangParser.js';

main();
main(undefined);
main('lang');
// @ts-expect-error The CLI helper expects a directory path string.
main(123);
