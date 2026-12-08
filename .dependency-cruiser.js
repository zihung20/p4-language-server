/**
 * Dependency direction, top to bottom (see docs/architecture/server/layers.md). A folder may
 * import folders below it, never above. Folders on the same row are independent.
 */
const LAYERS = [
	['lsp'],
	['workspace'],
	['features', 'compiler'],
	['crossUnit', 'knowledge'],
	['project'],
	['packs'],
	['rules'],
	['analysis'],
	['unit'],
	['files', 'preproc', 'parser'],
	['common'],
	['lexer']
];

const folder = (names) => `^server/src/(${names.join('|')})/`;

/** One rule per row: nothing in that row imports a row above it or a sibling. */
const layerRules = LAYERS.flatMap((row, i) =>
	row.map((name) => ({
		name: `layer-${name}`,
		severity: 'error',
		comment: `${name}/ may only import folders below it (${LAYERS.slice(i + 1)
			.flat()
			.join(', ')}).`,
		from: { path: folder([name]) },
		to: { path: folder([...LAYERS.slice(0, i).flat(), ...row.filter((n) => n !== name)]) }
	}))
);

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
	forbidden: [
		...layerRules,
		{
			name: 'no-circular-across-folders',
			severity: 'error',
			from: { path: '^server/src/([^/]+)/' },
			to: { circular: true, pathNot: '^server/src/$1/' }
		},
		{
			name: 'connection-only-in-lsp',
			severity: 'error',
			comment: 'Only lsp/ talks to the LSP connection; features may use LSP types.',
			from: { path: '^server/src/', pathNot: folder(['lsp']) },
			to: { path: 'vscode-languageserver/node' }
		},
		{
			name: 'features-are-independent',
			severity: 'error',
			comment: 'A feature (a file, or the completion/ folder) never imports another; move shared code down a layer.',
			from: { path: '^server/src/features/([^/.]+)' },
			to: { path: '^server/src/features/', pathNot: ['^server/src/features/$1(\\.ts$|/)', '^server/src/features/(locations|cursor)\\.ts$'] }
		},
		{
			name: 'import-folders-through-index',
			severity: 'error',
			comment: 'Folders with an index.ts are imported through it.',
			from: { path: '^server/src/([^/]+)/' },
			to: { path: '^server/src/(files|project|unit|packs|rules|crossUnit|compiler)/(?!index\\.ts$)', pathNot: '^server/src/$1/' }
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
	options: { tsConfig: { fileName: 'server/tsconfig.json' }, doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true }
};
