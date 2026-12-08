import type { Connection } from 'vscode-languageserver';
import { computeCompletion } from '../features/completion/index.js';
import { computeDefinition } from '../features/definition.js';
import { computeFoldingRanges } from '../features/folding.js';
import { computeDocumentHighlights } from '../features/highlights.js';
import { computeHover } from '../features/hover.js';
import { computeDocumentSymbols, computeWorkspaceSymbols } from '../features/outline.js';
import { computeReferences } from '../features/references.js';
import { computeRename, prepareRename } from '../features/rename.js';
import { computeSemanticTokens } from '../features/semanticTokens.js';
import { computeSignatureHelp } from '../features/signatureHelp.js';
import type { Session } from '../workspace/session.js';

/**
 * One handler per standard LSP request. Each finds the unit for the file
 * (`session.locate` for a position, `session.analysisFor` for a whole file)
 * and passes it to the feature function, which returns LSP types.
 */
export function registerFeatureHandlers(connection: Connection, session: Session): void {
	connection.onHover(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		return (at && computeHover(at)) ?? null;
	});

	connection.onCompletion(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		if (!at) {
			return [];
		}
		return computeCompletion(at, { includePaths: session.includeSearchPath(textDocument.uri, at.analysis) });
	});

	connection.onSignatureHelp(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		return (at && computeSignatureHelp(at)) ?? null;
	});

	connection.onDefinition(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		return at ? computeDefinition(at) : null;
	});

	connection.onReferences(({ textDocument, position, context }) => {
		const at = session.locate(textDocument.uri, position);
		return at ? computeReferences(session.allUnits(at.analysis), at, context.includeDeclaration) : null;
	});

	connection.onDocumentHighlight(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		return at ? computeDocumentHighlights(at) : null;
	});

	registerRenameHandlers(connection, session);
	registerWholeFileHandlers(connection, session);
}

/** Rename refusals (library symbols, bad names) become errors VS Code shows the user. */
function registerRenameHandlers(connection: Connection, session: Session): void {
	connection.onPrepareRename(({ textDocument, position }) => {
		const at = session.locate(textDocument.uri, position);
		const result = at ? prepareRename(at) : undefined;
		if (result && 'reason' in result) {
			throw new Error(result.reason);
		}
		return result ?? null;
	});

	connection.onRenameRequest(({ textDocument, position, newName }) => {
		const at = session.locate(textDocument.uri, position);
		const result = at ? computeRename(session.allUnits(at.analysis), at, newName) : undefined;
		if (result && 'reason' in result) {
			throw new Error(result.reason);
		}
		return result ?? null;
	});
}

function registerWholeFileHandlers(connection: Connection, session: Session): void {
	connection.onDocumentSymbol(({ textDocument }) => computeDocumentSymbols(session.analysisFor(textDocument.uri), textDocument.uri));

	connection.onWorkspaceSymbol(({ query }) => computeWorkspaceSymbols(session.allUnits(), query));

	connection.onFoldingRanges(({ textDocument }) => {
		const analysis = session.analysisFor(textDocument.uri);
		return computeFoldingRanges(analysis, textDocument.uri, session.tokensFor(analysis, textDocument.uri));
	});

	connection.languages.semanticTokens.on(({ textDocument }) =>
		computeSemanticTokens(session.analysisFor(textDocument.uri), textDocument.uri)
	);
}
