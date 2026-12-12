import js from '@eslint/js'
import globals from 'globals'
import svelte from 'eslint-plugin-svelte'
import ts from 'typescript-eslint'

export default ts.config(
  { ignores: ['dist', 'node_modules', 'public/models', 'e2e/out', 'coverage'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs['flat/recommended'],
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node, __BUILD_TIME__: 'readonly' } },
    rules: {
      // the code base passes browser objects without types in a few places on purpose (Human, wake lock)
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // plain hash links and generated markup: no router, no keyed lists needed
      'svelte/require-each-key': 'off',
      'svelte/no-navigation-without-resolve': 'off',
      'svelte/prefer-svelte-reactivity': 'off',
    },
  },
  {
    files: ['**/*.svelte'],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  { files: ['**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },
  {
    files: ['e2e/**', 'src/sw.js'],
    languageOptions: { globals: { ...globals.node, ...globals.serviceworker } },
    rules: { '@typescript-eslint/no-require-imports': 'off', 'no-empty': 'off', 'no-undef': 'off' },
  },
)
