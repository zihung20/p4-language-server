// Lint rules, including the readability limits from CLAUDE.md:
// files ≤ 400 lines, functions ≤ 60, nesting ≤ 4, ≤ 5 parameters, no `any`.
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
	{
		ignores: [
			'.vscode-test/**',
			'dist/**',
			'out/**',
			'.cache/**',
			'node_modules/**',
			'docs/.vitepress/cache/**',
			'docs/.vitepress/dist/**',
			'test/fixtures/**'
		]
	},
	...tseslint.configs.recommended,
	{
		files: ['server/src/**/*.ts', 'client/src/**/*.ts', 'shared/**/*.ts'],
		rules: {
			'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
			'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true, IIFEs: true }],
			'max-depth': ['error', 4],
			'max-params': ['error', 5],
			'@typescript-eslint/no-explicit-any': 'error',
			'@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
			'@typescript-eslint/consistent-type-imports': 'error'
		}
	},
	{
		// Type-aware: flags any call to an API marked @deprecated (VS Code, Node, LSP libraries, ours).
		files: ['server/src/**/*.ts', 'client/src/**/*.ts', 'shared/**/*.ts', 'test/**/*.ts', 'tools/**/*.ts'],
		languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
		rules: { '@typescript-eslint/no-deprecated': 'error' }
	},
	{ files: ['test/**/*.ts'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
	{ files: ['*.js', 'tools/**/*.ts'], languageOptions: { globals: globals.node } },
	prettier,
	{
		// After prettier, which turns `curly` off. Every if/else/loop body in braces,
		// and `const` unless the variable is reassigned.
		files: ['**/*.ts', '*.js'],
		rules: { curly: ['error', 'all'], 'prefer-const': 'error' }
	}
);
