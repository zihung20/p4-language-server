import {
	CompletionItem,
	DidChangeConfigurationNotification,
	ProposedFeatures,
	TextDocumentSyncKind,
	TextDocuments,
	createConnection,
	type InitializeParams,
	type InitializeResult
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import * as path from 'node:path';

import { lex } from './lexer/lexer.js';
import type { Token } from './lexer/token.js';
import { Analyzer, positionToOffset, type Analysis } from './analysis/analyzer.js';
import { IncludeGraph, uriToPath } from './preproc/includeGraph.js';
import { computeDiagnostics, type DiagnosticSettings } from './features/diagnostics.js';
import { computeHover } from './features/hover.js';
import { computeCompletion } from './features/completion.js';
import { computeSignatureHelp } from './features/signatureHelp.js';
import { SEMANTIC_TOKENS_LEGEND, computeSemanticTokens } from './features/semanticTokens.js';
import {
	computeDefinition,
	computeDocumentHighlights,
	computeDocumentSymbols,
	computeFoldingRanges,
	computeReferences,
	computeRename,
	computeWorkspaceSymbols,
	prepareRename,
	type NavigationDeps
} from './features/navigation.js';
import { P4cRunner, type CompilerSettings } from './features/p4cRunner.js';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let bundledIncludePath: string | undefined;
let hasConfigurationCapability = false;
let workspaceFolders: string[] = [];

const includes = new IncludeGraph({ userPaths: [] });
const analyzer = new Analyzer(includes);
const compiler = new P4cRunner();
const navigationDeps: NavigationDeps = { analyzer, includes };

interface Settings {
	readonly includePaths: readonly string[];
	readonly diagnostics: DiagnosticSettings;
	readonly compiler: CompilerSettings;
}

const DEFAULT_SETTINGS: Settings = {
	includePaths: [],
	diagnostics: { maxNumberOfProblems: 200, parserStates: true, headerValidity: true },
	compiler: { enable: false, path: 'p4c-bm2-ss', args: ['--p4v', '16'], runOn: 'save', includePaths: [] }
};

let settings: Settings = DEFAULT_SETTINGS;

/** Token streams are needed by several features, so they are cached per version. */
const tokenCache = new Map<string, { version: number; tokens: readonly Token[] }>();

function tokensFor(document: TextDocument): readonly Token[] {
	const cached = tokenCache.get(document.uri);
	if (cached && cached.version === document.version) return cached.tokens;
	const { tokens } = lex(document.getText());
	tokenCache.set(document.uri, { version: document.version, tokens });
	return tokens;
}

function analysisFor(document: TextDocument): Analysis {
	return analyzer.analyze(document.uri, document.getText(), document.version);
}

connection.onInitialize((params: InitializeParams): InitializeResult => {
	bundledIncludePath = (params.initializationOptions as { bundledIncludePath?: string } | undefined)
		?.bundledIncludePath;

	hasConfigurationCapability = Boolean(params.capabilities.workspace?.configuration);
	workspaceFolders = (params.workspaceFolders ?? [])
		.map((folder) => uriToPath(folder.uri))
		.filter((folder): folder is string => folder !== undefined);

	applyIncludePaths();

	return {
		capabilities: {
			textDocumentSync: TextDocumentSyncKind.Incremental,
			completionProvider: {
				// `.` for members, `<` for includes, `(` for arguments, and a space so
				// that `transition ` offers states without any prefix typed.
				triggerCharacters: ['.', '<', '"', '(', ' ', '@', ':'],
				resolveProvider: false
			},
			signatureHelpProvider: { triggerCharacters: ['(', ','], retriggerCharacters: [','] },
			hoverProvider: true,
			definitionProvider: true,
			referencesProvider: true,
			documentHighlightProvider: true,
			documentSymbolProvider: true,
			workspaceSymbolProvider: true,
			foldingRangeProvider: true,
			renameProvider: { prepareProvider: true },
			semanticTokensProvider: {
				legend: SEMANTIC_TOKENS_LEGEND,
				full: true,
				range: false
			}
		},
		serverInfo: { name: 'P4 Language Server', version: '0.1.0' }
	};
});

connection.onInitialized(() => {
	if (hasConfigurationCapability) {
		void connection.client.register(DidChangeConfigurationNotification.type, undefined);
	}
	void refreshSettings();
});

async function refreshSettings(): Promise<void> {
	if (!hasConfigurationCapability) return;

	try {
		const config = await connection.workspace.getConfiguration('p4');
		settings = {
			includePaths: config?.includePaths ?? [],
			diagnostics: {
				maxNumberOfProblems: config?.maxNumberOfProblems ?? 200,
				parserStates: config?.diagnostics?.parserStates ?? true,
				headerValidity: config?.diagnostics?.headerValidity ?? true
			},
			compiler: {
				enable: config?.compiler?.enable ?? false,
				path: config?.compiler?.path ?? 'p4c-bm2-ss',
				args: config?.compiler?.args ?? ['--p4v', '16'],
				runOn: config?.compiler?.runOn ?? 'save',
				includePaths: []
			}
		};
	} catch {
		settings = DEFAULT_SETTINGS;
	}

	applyIncludePaths();
	analyzer.invalidate();

	// Probing once here means the compiler's absence is discovered before the
	// first save, and never mentioned again.
	compiler.probe(settings.compiler);

	for (const document of documents.all()) void publishDiagnostics(document);
}

/** Resolves the configured include paths against the workspace folders. */
function applyIncludePaths(): void {
	const resolved = settings.includePaths.flatMap((dir) =>
		path.isAbsolute(dir) ? [dir] : workspaceFolders.map((folder) => path.resolve(folder, dir))
	);
	includes.setOptions({
		userPaths: resolved,
		...(bundledIncludePath ? { bundledPath: bundledIncludePath } : {})
	});
}

function searchPaths(document: TextDocument): string[] {
	const paths: string[] = [];
	const filePath = uriToPath(document.uri);
	if (filePath) paths.push(path.dirname(filePath));
	paths.push(
		...settings.includePaths.flatMap((dir) =>
			path.isAbsolute(dir) ? [dir] : workspaceFolders.map((folder) => path.resolve(folder, dir))
		)
	);
	if (bundledIncludePath) paths.push(bundledIncludePath);
	return paths;
}

connection.onDidChangeConfiguration(() => {
	void refreshSettings();
});

// --------------------------------------------------------------- diagnostics

const pending = new Map<string, NodeJS.Timeout>();
const DEBOUNCE_MS = 150;

function scheduleDiagnostics(document: TextDocument): void {
	const existing = pending.get(document.uri);
	if (existing) clearTimeout(existing);
	pending.set(
		document.uri,
		setTimeout(() => {
			pending.delete(document.uri);
			void publishDiagnostics(document);
		}, DEBOUNCE_MS)
	);
}

async function publishDiagnostics(document: TextDocument, fromSave = false): Promise<void> {
	const analysis = analysisFor(document);
	const diagnostics = computeDiagnostics(analysis, settings.diagnostics);

	connection.sendDiagnostics({ uri: document.uri, diagnostics });

	// The compiler runs only on save, and only when it is actually installed.
	if (fromSave && settings.compiler.enable && settings.compiler.runOn === 'save') {
		const compilerDiagnostics = await compiler.run(document.uri, document.getText(), {
			...settings.compiler,
			includePaths: searchPaths(document)
		});
		if (compilerDiagnostics.length > 0) {
			connection.sendDiagnostics({
				uri: document.uri,
				diagnostics: [...diagnostics, ...compilerDiagnostics]
			});
		}
	}
}

documents.onDidChangeContent((event) => {
	includes.setOverlay(event.document.uri, event.document.getText());
	scheduleDiagnostics(event.document);
});

documents.onDidSave((event) => {
	void publishDiagnostics(event.document, true);
});

documents.onDidClose((event) => {
	includes.setOverlay(event.document.uri, undefined);
	tokenCache.delete(event.document.uri);
	analyzer.invalidate(event.document.uri);
	connection.sendDiagnostics({ uri: event.document.uri, diagnostics: [] });
});

connection.onDidChangeWatchedFiles((event) => {
	// An included file changed on disk: drop everything, since any open file may
	// depend on it.
	for (const change of event.changes) includes.invalidate(change.uri);
	analyzer.invalidate();
	for (const document of documents.all()) scheduleDiagnostics(document);
});

// ------------------------------------------------------------------ features

/** Resolves a text-document position to a byte offset, or `undefined`. */
function locate(uri: string, position: { line: number; character: number }) {
	const document = documents.get(uri);
	if (!document) return undefined;
	const analysis = analysisFor(document);
	return {
		document,
		analysis,
		offset: positionToOffset(analysis.lineStarts, position),
		tokens: tokensFor(document)
	};
}

connection.onHover((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return undefined;
	return computeHover(located.analysis, located.offset, located.tokens) ?? null;
});

connection.onCompletion((params): CompletionItem[] => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return [];
	return computeCompletion(located.analysis, located.tokens, located.offset, {
		includePaths: searchPaths(located.document)
	});
});

connection.onSignatureHelp((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	return computeSignatureHelp(located.analysis, located.tokens, located.offset) ?? null;
});

connection.onDefinition((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	return computeDefinition(navigationDeps, located.analysis, located.offset, located.tokens);
});

connection.onReferences((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	return computeReferences(
		navigationDeps,
		located.analysis,
		located.offset,
		params.context?.includeDeclaration ?? true
	);
});

connection.onDocumentHighlight((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	return computeDocumentHighlights(located.analysis, located.offset);
});

connection.onDocumentSymbol((params) => {
	const document = documents.get(params.textDocument.uri);
	if (!document) return null;
	return computeDocumentSymbols(analysisFor(document));
});

connection.onWorkspaceSymbol((params) => {
	const analyses = documents.all().map((document) => analysisFor(document));
	return computeWorkspaceSymbols(analyses, params.query);
});

connection.onFoldingRanges((params) => {
	const document = documents.get(params.textDocument.uri);
	if (!document) return null;
	return computeFoldingRanges(analysisFor(document), tokensFor(document));
});

connection.onPrepareRename((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	const result = prepareRename(located.analysis, located.offset);
	if (!result) return null;
	// Refusing here gives the user the reason before they type a new name.
	if ('reason' in result) throw new Error(result.reason);
	return result;
});

connection.onRenameRequest((params) => {
	const located = locate(params.textDocument.uri, params.position);
	if (!located) return null;
	const result = computeRename(located.analysis, located.offset, params.newName);
	if (!result) return null;
	if ('reason' in result) throw new Error(result.reason);
	return result;
});

connection.languages.semanticTokens.on((params) => {
	const document = documents.get(params.textDocument.uri);
	if (!document) return { data: [] };
	return computeSemanticTokens(analysisFor(document));
});

documents.listen(connection);
connection.listen();
