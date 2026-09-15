import { URI } from 'vscode-uri';
import { parse, type ParseError } from '../parser/parser.js';
import type * as ast from '../parser/ast.js';
import { IncludeGraph } from '../preproc/includeGraph.js';
import type { IncludeDirective, PreprocDiagnostic } from '../preproc/preprocessor.js';
import { bind, collectDocComments, type BindDiagnostic, type BoundFile } from './binder.js';
import type { Scope, Sym } from './model.js';
import type { Span, Token } from '../lexer/token.js';

export interface ResolvedInclude extends IncludeDirective {
	readonly uri?: string;
	readonly searched: readonly string[];
}

export interface Analysis {
	readonly uri: string;
	readonly version: number;
	readonly text: string;
	readonly program: ast.Program;
	/**
	 * The tokens the parser saw: directives removed, macros expanded.
	 *
	 * Distinct from a fresh lex of `text`, which is what the completion features
	 * want. Only these carry `expandedFrom`, so hover on a macro use needs them.
	 */
	readonly preprocessedTokens: readonly Token[];
	readonly bound: BoundFile;
	readonly includes: readonly ResolvedInclude[];
	readonly inactiveRanges: readonly Span[];
	readonly parseErrors: readonly ParseError[];
	readonly preprocDiagnostics: readonly PreprocDiagnostic[];
	readonly bindDiagnostics: readonly BindDiagnostic[];
	/** Macros defined in this file, for hover on a macro use. */
	readonly macros: ReadonlyMap<string, { nameSpan: Span; bodyText: string }>;
	readonly lineStarts: readonly number[];
}

const MAX_INCLUDE_DEPTH = 24;

/**
 * Turns document text into a fully bound file, following `#include` edges.
 *
 * Included files are analysed separately and contribute their top-level scope
 * as an import, which is what keeps positions in the edited file exact while
 * still letting names resolve into `core.p4`.
 */
export class Analyzer {
	private readonly cache = new Map<string, { version: number; analysis: Analysis }>();

	constructor(readonly includes: IncludeGraph) {}

	invalidate(uri?: string): void {
		if (uri) this.cache.delete(uri);
		else this.cache.clear();
	}

	analyze(uri: string, text: string, version: number): Analysis {
		const cached = this.cache.get(uri);
		if (cached && cached.version === version && cached.analysis.text === text) {
			return cached.analysis;
		}

		this.includes.setOverlay(uri, text);
		const analysis = this.analyzeFile(uri, text, version, new Set());
		this.cache.set(uri, { version, analysis });
		return analysis;
	}

	private analyzeFile(
		uri: string,
		text: string,
		version: number,
		inProgress: Set<string>,
		depth = 0
	): Analysis {
		const pre = this.includes.getPreprocessed(uri) ?? { tokens: [], includes: [], macros: new Map(), inactiveRanges: [], diagnostics: [] };
		const { program, errors } = parse(pre.tokens);

		inProgress.add(uri);

		const resolvedIncludes: ResolvedInclude[] = [];
		const importedScopes: Scope[] = [];
		const preprocDiagnostics: PreprocDiagnostic[] = [...pre.diagnostics];

		if (depth < MAX_INCLUDE_DEPTH) {
			for (const directive of pre.includes) {
				const resolution = this.includes.resolve(directive.target, directive.system, uri);
				resolvedIncludes.push({ ...directive, ...resolution });

				if (!resolution.uri) {
					preprocDiagnostics.push({
						span: directive.targetSpan,
						message:
							`Cannot open include file \`${directive.target}\`. ` +
							`Add its directory to the \`p4.includePaths\` setting.`,
						severity: 'error'
					});
					continue;
				}

				// A cycle is normally prevented by an include guard, but a missing one
				// must not hang the server.
				if (inProgress.has(resolution.uri)) continue;

				const includedScope = this.scopeOf(resolution.uri, inProgress, depth + 1);
				if (includedScope) importedScopes.push(includedScope);
			}
		}

		inProgress.delete(uri);

		const docComments = collectDocComments(pre.tokens);
		const bound = bind({
			uri,
			program,
			importedScopes,
			isStdlib: this.includes.isStdlib(uri),
			docComments
		});

		const macros = new Map<string, { nameSpan: Span; bodyText: string }>();
		for (const [name, macro] of pre.macros) {
			macros.set(name, { nameSpan: macro.nameSpan, bodyText: macro.bodyText });
		}

		return {
			uri,
			version,
			text,
			program,
			preprocessedTokens: pre.tokens,
			bound,
			includes: resolvedIncludes,
			inactiveRanges: pre.inactiveRanges,
			parseErrors: errors,
			preprocDiagnostics,
			bindDiagnostics: bound.diagnostics,
			macros,
			lineStarts: computeLineStarts(text)
		};
	}

	/** Analyses an included file far enough to expose its top-level scope. */
	private scopeOf(uri: string, inProgress: Set<string>, depth: number): Scope | undefined {
		const cached = this.cache.get(uri);
		if (cached) return cached.analysis.bound.fileScope;

		const text = this.includes.getText(uri);
		if (text === undefined) return undefined;

		const analysis = this.analyzeFile(uri, text, -1, inProgress, depth);
		this.cache.set(uri, { version: -1, analysis });
		return analysis.bound.fileScope;
	}

	/** The analysis for an included file, for go-to-definition across files. */
	getCached(uri: string): Analysis | undefined {
		return this.cache.get(uri)?.analysis;
	}
}

export function computeLineStarts(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) starts.push(i + 1);
	}
	return starts;
}

export function offsetToPosition(
	lineStarts: readonly number[],
	offset: number
): { line: number; character: number } {
	let low = 0;
	let high = lineStarts.length - 1;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (lineStarts[mid]! <= offset) low = mid;
		else high = mid - 1;
	}
	return { line: low, character: offset - lineStarts[low]! };
}

export function positionToOffset(
	lineStarts: readonly number[],
	position: { line: number; character: number }
): number {
	const lineStart = lineStarts[Math.min(position.line, lineStarts.length - 1)] ?? 0;
	return lineStart + position.character;
}

export function uriBasename(uri: string): string {
	try {
		const path = URI.parse(uri).path;
		return path.slice(path.lastIndexOf('/') + 1);
	} catch {
		return uri;
	}
}

/** Finds the symbol whose declaration name span covers `offset`, if any. */
export function symbolAtOffset(bound: BoundFile, offset: number): Sym | undefined {
	for (const symbol of bound.allSymbols) {
		if (offset >= symbol.nameSpan.start && offset <= symbol.nameSpan.end) return symbol;
	}
	return undefined;
}
