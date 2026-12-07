// Keep dev-only files out of the .xpi (and out of what AMO reviews).
export default {
    ignoreFiles: ['test', 'ci', 'web-ext-config.mjs', '.woodpecker.yml', 'CLAUDE.md', 'docs', 'amo'],
};
