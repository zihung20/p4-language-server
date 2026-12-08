import type {
	CompletionItem,
	CompletionParams,
	Connection,
	Definition,
	DefinitionParams,
	DocumentHighlight,
	DocumentHighlightParams,
	DocumentSymbol,
	DocumentSymbolParams,
	FoldingRange,
	FoldingRangeParams,
	Hover,
	HoverParams,
	Location,
	PrepareRenameParams,
	PrepareRenameResult,
	ReferenceParams,
	RenameParams,
	SemanticTokens,
	SemanticTokensParams,
	SignatureHelp,
	SignatureHelpParams,
	SymbolInformation,
	WorkspaceEdit,
	WorkspaceSymbolParams
} from 'vscode-languageserver';
import { computeCompletion } from '../../features/completion/index.js';
import { computeDefinition } from '../../features/definition.js';
import { computeFoldingRanges } from '../../features/folding.js';
import { computeDocumentHighlights } from '../../features/highlights.js';
import { computeHover } from '../../features/hover/index.js';
import { computeDocumentSymbols, computeWorkspaceSymbols } from '../../features/outline.js';
import { computeReferences } from '../../features/references.js';
import { computeRename, prepareRename as findRenameTarget } from '../../features/rename.js';
import { computeSemanticTokens } from '../../features/semanticTokens.js';
import { computeSignatureHelp } from '../../features/signatureHelp.js';
import type { Session } from '../session/session.js';

/**
 * The standard LSP requests the server answers. Each answer finds the unit for
 * the file (`session.locate` for a position, `session.analysisFor` for a whole
 * file) and passes it to one feature, which returns LSP types.
 */
export class StandardRequests {
	constructor(private readonly session: Session) {}

	register(connection: Connection): void {
		connection.onHover((params) => this.hover(params));
		connection.onCompletion((params) => this.completion(params));
		connection.onSignatureHelp((params) => this.signatureHelp(params));
		connection.onDefinition((params) => this.definition(params));
		connection.onReferences((params) => this.references(params));
		connection.onDocumentHighlight((params) => this.highlights(params));
		connection.onPrepareRename((params) => this.prepareRename(params));
		connection.onRenameRequest((params) => this.rename(params));
		connection.onDocumentSymbol((params) => this.documentSymbols(params));
		connection.onWorkspaceSymbol((params) => this.workspaceSymbols(params));
		connection.onFoldingRanges((params) => this.foldingRanges(params));
		connection.languages.semanticTokens.on((params) => this.semanticTokens(params));
	}

	// #region hover
	private hover({ textDocument, position }: HoverParams): Hover | null {
		const at = this.session.locate(textDocument.uri, position);
		return (at && computeHover(at)) ?? null;
	}
	// #endregion hover

	private completion({ textDocument, position }: CompletionParams): CompletionItem[] {
		const at = this.session.locate(textDocument.uri, position);
		if (!at) {
			return [];
		}
		const includePaths = this.session.includeSearchPath(textDocument.uri, at.analysis);
		return computeCompletion(at, { includePaths });
	}

	private signatureHelp({ textDocument, position }: SignatureHelpParams): SignatureHelp | null {
		const at = this.session.locate(textDocument.uri, position);
		return (at && computeSignatureHelp(at)) ?? null;
	}

	private definition({ textDocument, position }: DefinitionParams): Definition | null {
		const at = this.session.locate(textDocument.uri, position);
		return at ? computeDefinition(at) : null;
	}

	private references({ textDocument, position, context }: ReferenceParams): Location[] | null {
		const at = this.session.locate(textDocument.uri, position);
		if (!at) {
			return null;
		}
		const units = this.session.allUnits(at.analysis);
		return computeReferences(units, at, context.includeDeclaration);
	}

	private highlights({ textDocument, position }: DocumentHighlightParams): DocumentHighlight[] | null {
		const at = this.session.locate(textDocument.uri, position);
		return at ? computeDocumentHighlights(at) : null;
	}

	/** A refusal (a library symbol, a bad name) is thrown, so VS Code shows it to the user. */
	private prepareRename({ textDocument, position }: PrepareRenameParams): PrepareRenameResult | null {
		const at = this.session.locate(textDocument.uri, position);
		const result = at ? findRenameTarget(at) : undefined;
		if (result && 'reason' in result) {
			throw new Error(result.reason);
		}
		return result ?? null;
	}

	private rename({ textDocument, position, newName }: RenameParams): WorkspaceEdit | null {
		const at = this.session.locate(textDocument.uri, position);
		if (!at) {
			return null;
		}
		const units = this.session.allUnits(at.analysis);
		const result = computeRename(units, at, newName);
		if (result && 'reason' in result) {
			throw new Error(result.reason);
		}
		return result ?? null;
	}

	private documentSymbols({ textDocument }: DocumentSymbolParams): DocumentSymbol[] {
		const analysis = this.session.analysisFor(textDocument.uri);
		return computeDocumentSymbols(analysis, textDocument.uri);
	}

	private workspaceSymbols({ query }: WorkspaceSymbolParams): SymbolInformation[] {
		const units = this.session.allUnits();
		return computeWorkspaceSymbols(units, query);
	}

	private foldingRanges({ textDocument }: FoldingRangeParams): FoldingRange[] {
		const analysis = this.session.analysisFor(textDocument.uri);
		const tokens = this.session.tokensFor(analysis, textDocument.uri);
		return computeFoldingRanges(analysis, textDocument.uri, tokens);
	}

	private semanticTokens({ textDocument }: SemanticTokensParams): SemanticTokens {
		const analysis = this.session.analysisFor(textDocument.uri);
		return computeSemanticTokens(analysis, textDocument.uri);
	}
}
