import { TextDocumentSyncKind, type ServerCapabilities } from 'vscode-languageserver/node';
import { SEMANTIC_TOKENS_LEGEND } from '../../features/semanticTokens.js';

/** What the server tells VS Code it can do, in reply to `initialize`. */
export const CAPABILITIES: ServerCapabilities = {
	textDocumentSync: TextDocumentSyncKind.Incremental,
	completionProvider: { triggerCharacters: ['.', '<', '"', '(', ' ', '@', ':'], resolveProvider: false },
	signatureHelpProvider: { triggerCharacters: ['(', ','], retriggerCharacters: [','] },
	hoverProvider: true,
	definitionProvider: true,
	referencesProvider: true,
	documentHighlightProvider: true,
	documentSymbolProvider: true,
	workspaceSymbolProvider: true,
	foldingRangeProvider: true,
	renameProvider: { prepareProvider: true },
	semanticTokensProvider: { legend: SEMANTIC_TOKENS_LEGEND, full: true, range: false }
};
