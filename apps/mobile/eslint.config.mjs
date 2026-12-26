import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import prettier from 'eslint-config-prettier'

const vueUvueConfigs = pluginVue.configs['flat/recommended'].map((config) => ({
  ...config,
  files: config.files?.map((pattern) => {
    const uvuePattern = pattern.replaceAll('.vue', '.uvue')
    return uvuePattern.startsWith('**/') || uvuePattern.startsWith('/')
      ? uvuePattern
      : `**/${uvuePattern}`
  }) ?? ['**/*.uvue'],
}))

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/unpackage/**', '**/.hbuilderx/**', '**/uni_modules/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,uts,uvue}'],
    languageOptions: {
      parserOptions: {
        extraFileExtensions: ['.uvue', '.uts'],
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
  ...vueUvueConfigs,
  {
    files: ['**/*.uvue'],
    languageOptions: {
      parserOptions: {
        extraFileExtensions: ['.uvue'],
      },
    },
  },
  {
    files: ['**/*.uvue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
      },
    },
  },
  {
    files: ['**/*.uts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        extraFileExtensions: ['.uts'],
      },
    },
  },
  {
    files: ['**/*.{ts,uts,uvue}'],
    rules: {
      'no-undef': 'off',
    },
  },
  {
    files: ['**/*.uvue'],
    rules: {
      'vue/multi-word-component-names': 'off',
    },
  },
  prettier,
)
