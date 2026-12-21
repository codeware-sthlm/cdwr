import playwright from 'eslint-plugin-playwright';

import baseConfig from '../../eslint.config.mjs';

export default [
  playwright.configs['flat/recommended'],
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.js'],
    // Override or add rules here
    rules: {}
  },
  {
    // The harness renders the desk's own source from fixture data, and the audit reads the desk's
    // routes from it; an app has no import alias
    files: ['harness/**/*.ts', 'harness/**/*.tsx', 'src/audit.spec.ts'],
    rules: { '@nx/enforce-module-boundaries': 'off' }
  }
];
