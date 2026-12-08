import { SemanticTokensBuilder, type SemanticTokens, type SemanticTokensLegend } from 'vscode-languageserver';
import {
	type Analysis,
	type ast,
	findAnnotation,
	type Reference,
	type Span,
	type Sym,
	type SymbolKind
} from '../frontend/index.js';
import { inFile } from './locations.js';

/**
 * Token types, in legend order: the standard LSP set, then the P4 ones from
 * `package.json`, whose `superType` borrows a C++ colour (docs/architecture/language.md).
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
	'inout'
] as const;

type TokenType = (typeof TOKEN_TYPES)[number];
type TokenModifier = (typeof TOKEN_MODIFIERS)[number];

export const SEMANTIC_TOKENS_LEGEND: SemanticTokensLegend = {
	tokenTypes: [...TOKEN_TYPES],
	tokenModifiers: [...TOKEN_MODIFIERS]
};

const TYPE_INDEX = new Map<TokenType, number>(TOKEN_TYPES.map((name, index) => [name, index]));
const MODIFIER_BIT = new Map<TokenModifier, number>(TOKEN_MODIFIERS.map((name, index) => [name, 1 << index]));

/** Colours every resolved name by what it is, which a TextMate grammar cannot know. */
export function computeSemanticTokens(analysis: Analysis, uri: string): SemanticTokens {
	const firstLine = analysis.map.file(uri)?.firstLine ?? 0;
	const builder = new SemanticTokensBuilder();

	for (const token of classifiedReferences(analysis)) {
		if (!inFile(analysis, uri, token.span)) {
			continue;
		}
		// The protocol allows no token to span lines.
		for (const piece of splitByLine(analysis, token.span)) {
			builder.push(piece.line - firstLine, piece.character, piece.length, token.type, token.modifiers);
		}
	}

	return builder.build();
}

/** A legend type index and modifier bit set, as the protocol encodes them. */
interface Classification {
	readonly type: number;
	readonly modifiers: number;
}

interface ClassifiedSpan extends Classification {
	readonly span: Span;
}

/** Every classified reference of the unit, in document order as the protocol requires. */
function classifiedReferences(analysis: Analysis): ClassifiedSpan[] {
	const classified: ClassifiedSpan[] = [];
	for (const reference of analysis.names.references) {
		const isEmpty = reference.span.end <= reference.span.start;
		const classification = isEmpty ? undefined : classify(reference);
		if (classification) {
			classified.push({ span: reference.span, ...classification });
		}
	}
	return classified.sort((a, b) => a.span.start - b.span.start);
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

function modifierBits(modifiers: readonly TokenModifier[]): number {
	return modifiers.reduce((sum, modifier) => sum | MODIFIER_BIT.get(modifier)!, 0);
}

function classify(reference: Reference): Classification | undefined {
	const symbol = reference.symbol;
	// `accept` and `reject` have no declaration but are still parser states.
	if (!symbol) {
		return reference.role === 'state'
			? { type: TYPE_INDEX.get('parserState')!, modifiers: modifierBits(['defaultLibrary', 'readonly']) }
			: undefined;
	}
	const type = tokenTypeIndex(symbol, reference);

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
	return { type, modifiers: modifierBits(modifiers) };
}

function tokenTypeIndex(symbol: Sym, reference: Reference): number {
	const name = TYPE_OF_KIND[symbol.kind];
	// A match kind only reads as one in the key list; elsewhere it is a name.
	if (name === 'matchKind' && reference.role !== 'read' && reference.role !== 'declaration') {
		return TYPE_INDEX.get('enumMember')!;
	}
	return TYPE_INDEX.get(name)!;
}

function isDeprecated(symbol: Sym): boolean {
	return findAnnotation(symbol, 'deprecated') !== undefined;
}
