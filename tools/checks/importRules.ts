import { existsSync } from 'node:fs';
import type { IConfiguration, IForbiddenRuleType } from 'dependency-cruiser';

/**
 * Dependency direction, top to bottom (see docs/architecture/server.md). A folder
 * may import folders below it, never above. Folders on the same row are independent.
 * A folder means its own files; its subfolders listed here are separate rows.
 * `features` and `targets` sit side by side: lsp/ calls both, and `features-
 * and-targets-are-independent` below keeps either from importing the other.
 */
const LAYERS = [
	['lsp/connection'],
	['lsp/session'],
	['features', 'features/compiler'],
	['features/crossUnit', 'features/knowledge'],
	['targets'],
	['targets/packs'],
	['frontend'],
	['frontend/semantics'],
	['frontend/semantics/checks'],
	['frontend/semantics/checks/rules'],
	['frontend/semantics/queries'],
	['frontend/semantics/binder'],
	['frontend/syntax'],
	['frontend/syntax/unit'],
	['frontend/semantics/problems', 'frontend/syntax/parser'],
	['frontend/syntax/ast', 'frontend/syntax/unit/preproc'],
	['frontend/syntax/unit/lexer'],
	['files']
];
const FOLDERS = LAYERS.flat();

/** The files of one folder, without its subfolders that are rows of their own. */
const folderPattern = (name: string): string => {
	const own = FOLDERS.filter((other) => other.startsWith(`${name}/`)).map((other) => other.slice(name.length + 1));
	return `^server/src/${name}/` + (own.length > 0 ? `(?!(${own.join('|')})/)` : '');
};
const anyFolderPattern = (names: string[]): string => `(${names.map(folderPattern).join('|')})`;

const layerRules: IForbiddenRuleType[] = LAYERS.flatMap((row, i) =>
	row.flatMap((name) => {
		const forbidden = [...LAYERS.slice(0, i).flat(), ...row.filter((n) => n !== name)];
		if (forbidden.length === 0) {
			return [];
		}
		const below = LAYERS.slice(i + 1)
			.flat()
			.join(', ');
		return [
			{
				name: `layer-${name}`,
				severity: 'error' as const,
				comment: `${name}/ may only import folders below it (${below}).`,
				from: { path: folderPattern(name) },
				to: { path: anyFolderPattern(forbidden) }
			}
		];
	})
);

/** Behind its index.ts, frontend/ hides its subfolders too; any other folder hides its own files. */
const hiddenPattern = (name: string): string => (name === 'frontend' ? '^server/src/frontend/' : folderPattern(name));

/** A folder with an index.ts keeps its other files private: others import the index. */
const indexRules: IForbiddenRuleType[] = FOLDERS.filter((name) =>
	existsSync(new URL(`../../server/src/${name}/index.ts`, import.meta.url))
).map((name) => ({
	name: `import-${name}-through-index`,
	severity: 'error',
	from: { path: '^server/src/', pathNot: hiddenPattern(name) },
	to: { path: hiddenPattern(name) + '(?!index\\.ts$)' }
}));

const config: IConfiguration = {
	forbidden: [
		...layerRules,
		...indexRules,
		{
			name: 'no-circular-across-folders',
			severity: 'error',
			from: { path: '^server/src/([^/]+)/' },
			to: { circular: true, pathNot: '^server/src/$1/' }
		},
		{
			name: 'connection-only-in-lsp',
			severity: 'error',
			comment: 'Only lsp/connection/ talks to the LSP connection; features may use LSP types.',
			from: { path: '^server/src/', pathNot: folderPattern('lsp/connection') },
			to: { path: 'vscode-languageserver/node' }
		},
		{
			name: 'features-and-targets-are-independent',
			severity: 'error',
			comment: 'lsp/ calls both and passes what one needs from the other; they share only frontend/ and files/.',
			from: { path: '^server/src/features/' },
			to: { path: '^server/src/targets/' }
		},
		{
			name: 'features-are-independent',
			severity: 'error',
			comment:
				'A feature (a file, or a folder such as completion/) never imports another; move shared code down a layer.',
			from: { path: '^server/src/features/(?!crossUnit/|knowledge/)([^/.]+)' },
			to: {
				path: '^server/src/features/',
				pathNot: [
					'^server/src/features/$1(\\.ts$|/)',
					'^server/src/features/(locations|cursor)\\.ts$',
					'^server/src/features/(crossUnit|knowledge)/'
				]
			}
		},
		{
			name: 'client-and-server-share-only-protocol',
			severity: 'error',
			comment: 'The client and the server are separate programs; they share shared/ only.',
			from: { path: '^client/' },
			to: { path: '^server/' }
		},
		{
			name: 'shared-is-standalone',
			severity: 'error',
			from: { path: '^shared/' },
			to: { path: '^(client|server)/' }
		}
	],
	options: {
		tsConfig: { fileName: 'server/tsconfig.json' },
		doNotFollow: { path: 'node_modules' },
		tsPreCompilationDeps: true
	}
};

export default config;
