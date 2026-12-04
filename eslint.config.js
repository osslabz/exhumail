import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const TEST_ID_MESSAGE =
  'Test ids are for tests; give production code an attribute of its own.';

export default defineConfig(
  {
    ignores: [
      'dist/',
      'dist-single/',
      'test-results/',
      'coverage/',
      'playwright-report/',
      'fixtures/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...svelte.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.js'] },
        extraFileExtensions: ['.svelte'],
      },
    },
  },
  {
    files: [
      'src/ui/**',
      'src/worker/**',
      'src/probe/**',
      'scripts/bench/benchPage.ts',
      'scripts/bench/attributionWorker.ts',
    ],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['*.{js,ts}', 'build/**', 'scripts/**', 'tests/**'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'Literal[value=/data-testid/]', message: TEST_ID_MESSAGE },
        {
          selector: 'TemplateElement[value.raw=/data-testid/]',
          message: TEST_ID_MESSAGE,
        },
        {
          selector:
            "MemberExpression[property.name='testid']:not(AssignmentExpression > MemberExpression.left)",
          message: TEST_ID_MESSAGE,
        },
        {
          selector:
            "MemberExpression[computed=true][property.value='testid']:not(AssignmentExpression > MemberExpression.left)",
          message: TEST_ID_MESSAGE,
        },
        {
          selector: "ObjectPattern > Property[key.name='testid']",
          message: TEST_ID_MESSAGE,
        },
      ],
    },
  },
  {
    files: ['src/core/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['**/ui/**', '**/worker/**', '**/probe/**'] },
      ],
    },
  },
  {
    files: ['src/worker/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/ui/**'] }],
    },
  },
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
