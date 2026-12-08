// Lint rules, including the readability limits from CLAUDE.md:
// files ≤ 400 lines, functions ≤ 60, nesting ≤ 4, ≤ 5 parameters, no `any`,
// a name for any object type with more than one field or another inside it,
// no type assertions but `as const`, no unnamed numbers outside tests,
// and lines of at most 120 columns, comments included.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

// Same as printWidth in .prettierrc.json.
const MAX_LINE_WIDTH = 120;

export default defineConfig(
	{
		ignores: [
			'.vscode-test/**',
			'dist/**',
			'.cache/**',
			'docs/.vitepress/cache/**',
			'docs/.vitepress/dist/**',
			'test/fixtures/**'
		]
	},
	tseslint.configs.recommended,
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
		// Every file, config files included, so a deprecated helper anywhere gets caught.
		files: ['**/*.ts', '*.js'],
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ['*.js'] },
				tsconfigRootDir: import.meta.dirname
			}
		},
		rules: { '@typescript-eslint/no-deprecated': 'error' }
	},
	{
		// A union of object types is fine: each member is one case, and `kind` names it.
		files: ['**/*.ts'],
		rules: {
			'no-restricted-syntax': [
				'error',
				{
					selector: ':not(TSTypeAliasDeclaration, TSUnionType) > TSTypeLiteral[members.length>1]',
					message: 'Name this object type: declare an interface, or use one that exists, such as an LSP type.'
				},
				{
					selector: ':not(TSTypeAliasDeclaration, TSUnionType) > TSTypeLiteral TSTypeLiteral',
					message: 'Name the outer object type, so its fields read one level at a time.'
				},
				{
					// `* as` stays for modules whose prefix adds meaning: ast, vscode, path, os.
					selector: 'ImportDeclaration[source.value=/^(node:)?fs$/] > ImportNamespaceSpecifier',
					message: "Import the fs functions you use by name: import { readFileSync } from 'node:fs'."
				},
				{
					// One style for the whole repo; nothing here needs runtime privacy, as a published library would.
					selector: 'PrivateIdentifier',
					message: 'Use the private keyword, as the rest of the repo does: private current: Settings.'
				}
			]
		}
	},
	{
		// A cast silences the compiler; narrow with a check, annotate data where it enters, or use `satisfies`.
		files: ['**/*.ts'],
		rules: { '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }] }
	},
	{
		// Tests are left out: a literal there is the expected value, which a name would hide.
		files: [
			'server/src/**/*.ts',
			'client/src/**/*.ts',
			'shared/**/*.ts',
			'tools/**/*.ts',
			'docs/.vitepress/**/*.ts'
		],
		rules: {
			'@typescript-eslint/no-magic-numbers': [
				'error',
				{
					ignore: [-1, 0, 1, 2, '0n', '1n'],
					ignoreEnums: true,
					ignoreNumericLiteralTypes: true,
					ignoreReadonlyClassProperties: true,
					ignoreTypeIndexes: true,
					ignoreArrayIndexes: true,
					ignoreDefaultValues: true
				}
			]
		}
	},
	{ files: ['test/**/*.ts'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
	{ files: ['*.js', 'tools/**/*.ts'], languageOptions: { globals: globals.node } },
	prettier,
	{
		// After prettier, which turns `curly` off. Every if/else/loop body in braces,
		// and `const` unless the variable is reassigned.
		files: ['**/*.ts', '*.js'],
		rules: { curly: ['error', 'all'], 'prefer-const': 'error' }
	},
	{
		// Prettier wraps code at its printWidth but never rewraps a comment.
		// A long string stays whole, so it can be searched for.
		// Core max-len is deprecated in favour of @stylistic/max-len; swap when that plugin is added.
		files: ['**/*.ts', '*.js'],
		rules: {
			'max-len': [
				'error',
				{
					code: MAX_LINE_WIDTH,
					tabWidth: 4,
					ignoreUrls: true,
					ignoreStrings: true,
					ignoreTemplateLiterals: true,
					ignoreRegExpLiterals: true
				}
			]
		}
	}
);
