import { SemanticTokensBuilder, type SemanticTokens, type SemanticTokensLegend } from 'vscode-languageserver';
import type { Span } from '../lexer/token.js';
import type { Analysis } from '../analysis/analyzer.js';
import { inFile } from './locations.js';
import type * as ast from '../parser/ast/index.js';
import type { Reference, Sym, SymbolKind } from '../analysis/model.js';

/**
 * Token types, in the order the legend indexes them.
 *
 * The first block is the standard LSP set, which every theme already colours.
 * The last four are the P4-specific ones declared in `package.json`. Their
 * `superType` picks the colour: no theme knows P4, so each borrows the nearest
 * C++ idea (docs/decisions/009-colours.md).
 */
const TOKEN_TYPES = [
	'namespace',
	'type',
	'class',
	'enum',
	'interface',
	'struct',
	'typeParameter',
	'parameter',
	'variable',
	'property',
	'enumMember',
	'function',
	'method',
	'keyword',
	'modifier',
	'comment',
	'string',
	'number',
	'operator',
	'label',
	// P4-specific
	'parserState',
	'table',
	'action',
	'matchKind'
] as const;

const TOKEN_MODIFIERS = [
	'declaration',
	'definition',
	'readonly',
	'defaultLibrary',
	'deprecated',
	// P4-specific
	'header',
	'headerUnion',
	'structType',
	'in',
	'out',
	'inout',
	'inactive'
] as const;

type TokenType = (typeof TOKEN_TYPES)[number];
type TokenModifier = (typeof TOKEN_MODIFIERS)[number];

export const SEMANTIC_TOKENS_LEGEND: SemanticTokensLegend = {
	tokenTypes: [...TOKEN_TYPES],
	tokenModifiers: [...TOKEN_MODIFIERS]
};

const TYPE_INDEX = new Map<TokenType, number>(TOKEN_TYPES.map((name, index) => [name, index]));
const MODIFIER_BIT = new Map<TokenModifier, number>(TOKEN_MODIFIERS.map((name, index) => [name, 1 << index]));

/**
 * Classifies every resolved name in the file.
 *
 * This is what a TextMate grammar cannot do: it has no way to know that
 * `ethernet_t` is a header while `metadata` is a struct, that `parse_ipv4` is a
 * parser state rather than an ordinary identifier, or that `extract` came from
 * `core.p4` rather than from the file being edited.
 */
export function computeSemanticTokens(analysis: Analysis, uri: string): SemanticTokens {
	const firstLine = analysis.map.file(uri)?.firstLine ?? 0;
	const builder = new SemanticTokensBuilder();

	interface Entry {
		readonly span: Span;
		readonly type: number;
		readonly modifiers: number;
	}
	const entries: Entry[] = [];

	for (const reference of analysis.bound.references) {
		if (reference.span.end <= reference.span.start) {
			continue;
		}

		const classification = classify(reference);
		if (!classification) {
			continue;
		}

		entries.push({
			span: reference.span,
			type: classification.type,
			modifiers: classification.modifiers
		});
	}

	// Regions excluded by the preprocessor, greyed out the way C and C++ do it.
	for (const span of analysis.unit.inactiveRanges) {
		if (span.end <= span.start) {
			continue;
		}
		entries.push({
			span,
			type: TYPE_INDEX.get('comment')!,
			modifiers: MODIFIER_BIT.get('inactive')!
		});
	}

	// The protocol requires tokens in document order, and each must sit on a
	// single line, so multi-line spans are split here.
	entries.sort((a, b) => a.span.start - b.span.start);

	for (const entry of entries) {
		if (!inFile(analysis, uri, entry.span)) {
			continue;
		}
		for (const piece of splitByLine(analysis, entry.span)) {
			builder.push(piece.line - firstLine, piece.character, piece.length, entry.type, entry.modifiers);
		}
	}

	return builder.build();
}

interface LinePiece {
	readonly line: number;
	readonly character: number;
	readonly length: number;
}

/** Pieces in unit lines; the caller shifts them to the file. */
function splitByLine(analysis: Analysis, span: Span): LinePiece[] {
	const start = analysis.map.unitPosition(span.start);
	const end = analysis.map.unitPosition(span.end);

	if (start.line === end.line) {
		return [{ line: start.line, character: start.character, length: end.character - start.character }];
	}

	const pieces: LinePiece[] = [];
	for (let line = start.line; line <= end.line && line < analysis.map.lineStarts.length; line++) {
		const lineStart = analysis.map.lineStarts[line]!;
		const lineEnd = analysis.map.lineStarts[line + 1] ?? analysis.unit.text.length;
		const from = Math.max(span.start, lineStart);
		const to = Math.min(span.end, lineEnd);
		// Trim the newline so the highlight does not bleed into the next line.
		const length = Math.max(0, to - from - (analysis.unit.text[to - 1] === '\n' ? 1 : 0));
		if (length > 0) {
			pieces.push({ line, character: from - lineStart, length });
		}
	}
	return pieces;
}

/** Token type for each symbol kind. */
const TYPE_OF_KIND: Record<SymbolKind, TokenType> = {
	header: 'type',
	headerUnion: 'type',
	struct: 'type',
	typedef: 'type',
	newtype: 'type',
	enum: 'enum',
	extern: 'interface',
	parser: 'class',
	parserType: 'class',
	control: 'class',
	controlType: 'class',
	package: 'class',
	state: 'parserState',
	table: 'table',
	action: 'action',
	method: 'method',
	function: 'function',
	field: 'property',
	parameter: 'parameter',
	enumMember: 'enumMember',
	error: 'enumMember',
	matchKind: 'matchKind',
	typeParam: 'typeParameter',
	constant: 'variable',
	variable: 'variable',
	instance: 'variable',
	valueSet: 'variable'
};

/** Modifiers that follow from the symbol kind alone. */
const MODIFIERS_OF_KIND: Partial<Record<SymbolKind, readonly TokenModifier[]>> = {
	header: ['header'],
	headerUnion: ['headerUnion'],
	struct: ['structType'],
	constant: ['readonly'],
	enumMember: ['readonly'],
	error: ['readonly'],
	matchKind: ['readonly']
};

/** A parameter with no direction behaves as `in`. */
const MODIFIERS_OF_DIRECTION: Record<ast.Direction, readonly TokenModifier[]> = {
	in: ['in', 'readonly'],
	out: ['out'],
	inout: ['inout'],
	none: ['in']
};

function bits(modifiers: readonly TokenModifier[]): number {
	return modifiers.reduce((sum, modifier) => sum | MODIFIER_BIT.get(modifier)!, 0);
}

function classify(reference: Reference): { type: number; modifiers: number } | undefined {
	const symbol = reference.symbol;
	// `accept` and `reject` have no declaration but are still parser states.
	if (!symbol) {
		return reference.role === 'state'
			? { type: TYPE_INDEX.get('parserState')!, modifiers: bits(['defaultLibrary', 'readonly']) }
			: undefined;
	}
	const type = typeOf(symbol, reference);

	const modifiers: TokenModifier[] = [...(MODIFIERS_OF_KIND[symbol.kind] ?? [])];
	if (symbol.kind === 'parameter') {
		modifiers.push(...(MODIFIERS_OF_DIRECTION[symbol.direction ?? 'none'] ?? []));
	}
	if (reference.role === 'declaration') {
		modifiers.push('declaration', 'definition');
	}
	if (symbol.isLibrary) {
		modifiers.push('defaultLibrary');
	}
	if (isDeprecated(symbol)) {
		modifiers.push('deprecated');
	}
	return { type, modifiers: bits(modifiers) };
}

function typeOf(symbol: Sym, reference: Reference): number {
	const name = TYPE_OF_KIND[symbol.kind];
	// A match kind only reads as one in the key list; elsewhere it is a name.
	if (name === 'matchKind' && reference.role !== 'read' && reference.role !== 'declaration') {
		return TYPE_INDEX.get('enumMember')!;
	}
	return TYPE_INDEX.get(name)!;
}

function isDeprecated(symbol: Sym): boolean {
	const annotations = (symbol.node as { annotations?: Array<{ name: { text: string } }> }).annotations;
	return annotations?.some((annotation) => annotation.name.text === 'deprecated') ?? false;
}
