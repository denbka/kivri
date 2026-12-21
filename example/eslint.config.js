const js = require('@eslint/js');
const { defineConfig } = require('eslint/config');
const reactNative = require('@react-native/eslint-plugin');
const hooks = require('eslint-plugin-react-hooks');
const jestPlugin = require('eslint-plugin-jest');
const ts = require('typescript-eslint');

module.exports = defineConfig(
  { ignores: ['android/**', 'ios/**', 'coverage/**', 'vendor/**'] },
  js.configs.recommended,
  {
    files: ['*.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { __dirname: 'readonly' } },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [ts.configs.recommended, hooks.configs.flat.recommended],
    plugins: { '@react-native': reactNative },
    rules: { '@react-native/no-deep-imports': 'error' },
  },
  { files: ['__tests__/**/*.{js,ts,tsx}'], extends: [jestPlugin.configs['flat/recommended']] },
);
