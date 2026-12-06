import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const TEST_ID_MESSAGE =
  'Test ids are for tests; give production code an attribute of its own.';
const CALLBACK_PROP_MESSAGE =
  'Callback props are camelCase (onPick); lowercase names are for DOM events.';

function restrictImports(group, message) {
  return {
    'no-restricted-imports': ['error', { patterns: [{ group, message }] }],
  };
}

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
  { rules: { '@typescript-eslint/no-non-null-assertion': 'error' } },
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
        {
          selector:
            "TSInterfaceDeclaration[id.name='Props'] > TSInterfaceBody > TSPropertySignature[key.name=/^on[a-z]/]:has(TSFunctionType)",
          message: CALLBACK_PROP_MESSAGE,
        },
        {
          selector:
            "VariableDeclarator[init.callee.name='$props'] > ObjectPattern > TSTypeAnnotation > TSTypeLiteral > TSPropertySignature[key.name=/^on[a-z]/]:has(TSFunctionType)",
          message: CALLBACK_PROP_MESSAGE,
        },
      ],
    },
  },
  {
    files: ['src/core/**'],
    rules: restrictImports(
      ['**/ui/**', '**/worker/**', '**/probe/**', '**/build/**'],
      'Core runs on both threads and imports no other layer.',
    ),
  },
  {
    files: ['src/worker/**'],
    rules: restrictImports(
      ['**/ui/**', '**/probe/**', '**/build/**'],
      'The worker imports core only.',
    ),
  },
  {
    files: ['src/ui/**'],
    rules: restrictImports(
      [
        '**/worker/**',
        '!**/worker/api',
        '!**/worker/api.ts',
        '**/probe/**',
        '**/build/**',
      ],
      'The UI imports core and src/worker/api only.',
    ),
  },
  {
    // The factories construct the worker from its entry module.
    files: ['src/ui/createAppWorker.*.ts'],
    rules: restrictImports(
      ['**/probe/**', '**/build/**'],
      'The worker factories import core and worker modules only.',
    ),
  },
  {
    files: ['src/probe/**'],
    rules: restrictImports(
      ['**/ui/**', '**/build/**'],
      'The probe imports core and worker modules only.',
    ),
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
