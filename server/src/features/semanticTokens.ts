import {
	SemanticTokensBuilder,
	type SemanticTokens,
	type SemanticTokensLegend
} from 'vscode-languageserver';
import type { Span } from '../lexer/token.js';
import type { Analysis } from '../analysis/analyzer.js';
import { offsetToPosition } from '../analysis/analyzer.js';
import type { Reference, Sym } from '../analysis/model.js';

/**
 * Token types, in the order the legend indexes them.
 *
 * The first block is the standard LSP set, which every theme already colours.
 * The last four are the P4-specific ones declared in `package.json`, each with
 * a `superType` so a theme that has never heard of P4 still renders them.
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
const MODIFIER_BIT = new Map<TokenModifier, number>(
	TOKEN_MODIFIERS.map((name, index) => [name, 1 << index])
);

/**
 * Classifies every resolved name in the file.
 *
 * This is what a TextMate grammar cannot do: it has no way to know that
 * `ethernet_t` is a header while `metadata` is a struct, that `parse_ipv4` is a
 * parser state rather than an ordinary identifier, or that `extract` came from
 * `core.p4` rather than from the file being edited.
 */
export function computeSemanticTokens(analysis: Analysis): SemanticTokens {
	const builder = new SemanticTokensBuilder();

	interface Entry {
		readonly span: Span;
		readonly type: number;
		readonly modifiers: number;
	}
	const entries: Entry[] = [];

	for (const reference of analysis.bound.references) {
		if (reference.span.end <= reference.span.start) continue;

		const classification = classify(reference);
		if (!classification) continue;

		entries.push({
			span: reference.span,
			type: classification.type,
			modifiers: classification.modifiers
		});
	}

	// Regions excluded by the preprocessor, greyed out the way C and C++ do it.
	for (const span of analysis.inactiveRanges) {
		if (span.end <= span.start) continue;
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
		for (const piece of splitByLine(analysis, entry.span)) {
			builder.push(piece.line, piece.character, piece.length, entry.type, entry.modifiers);
		}
	}

	return builder.build();
}

interface LinePiece {
	readonly line: number;
	readonly character: number;
	readonly length: number;
}

function splitByLine(analysis: Analysis, span: Span): LinePiece[] {
	const start = offsetToPosition(analysis.lineStarts, span.start);
	const end = offsetToPosition(analysis.lineStarts, span.end);

	if (start.line === end.line) {
		return [{ line: start.line, character: start.character, length: end.character - start.character }];
	}

	const pieces: LinePiece[] = [];
	for (let line = start.line; line <= end.line && line < analysis.lineStarts.length; line++) {
		const lineStart = analysis.lineStarts[line]!;
		const lineEnd = analysis.lineStarts[line + 1] ?? analysis.text.length;
		const from = Math.max(span.start, lineStart);
		const to = Math.min(span.end, lineEnd);
		// Trim the newline so the highlight does not bleed into the next line.
		const length = Math.max(0, to - from - (analysis.text[to - 1] === '\n' ? 1 : 0));
		if (length > 0) pieces.push({ line, character: from - lineStart, length });
	}
	return pieces;
}

function classify(reference: Reference): { type: number; modifiers: number } | undefined {
	const symbol = reference.symbol;

	// `accept` and `reject` have no declaration but are still parser states.
	if (!symbol) {
		if (reference.role === 'state') {
			return {
				type: TYPE_INDEX.get('parserState')!,
				modifiers: MODIFIER_BIT.get('defaultLibrary')! | MODIFIER_BIT.get('readonly')!
			};
		}
		return undefined;
	}

	const type = typeOf(symbol, reference);
	if (type === undefined) return undefined;

	let modifiers = 0;
	if (reference.role === 'declaration') {
		modifiers |= MODIFIER_BIT.get('declaration')! | MODIFIER_BIT.get('definition')!;
	}
	if (symbol.isStdlib) modifiers |= MODIFIER_BIT.get('defaultLibrary')!;
	if (isDeprecated(symbol)) modifiers |= MODIFIER_BIT.get('deprecated')!;

	switch (symbol.kind) {
		case 'header':
			modifiers |= MODIFIER_BIT.get('header')!;
			break;
		case 'headerUnion':
			modifiers |= MODIFIER_BIT.get('headerUnion')!;
			break;
		case 'struct':
			modifiers |= MODIFIER_BIT.get('structType')!;
			break;
		case 'constant':
		case 'enumMember':
		case 'error':
		case 'matchKind':
			modifiers |= MODIFIER_BIT.get('readonly')!;
			break;
		case 'parameter':
			if (symbol.direction === 'in') modifiers |= MODIFIER_BIT.get('in')! | MODIFIER_BIT.get('readonly')!;
			else if (symbol.direction === 'out') modifiers |= MODIFIER_BIT.get('out')!;
			else if (symbol.direction === 'inout') modifiers |= MODIFIER_BIT.get('inout')!;
			else modifiers |= MODIFIER_BIT.get('in')!;
			break;
		default:
			break;
	}

	return { type, modifiers };
}

function typeOf(symbol: Sym, reference: Reference): number | undefined {
	const name = (() => {
		switch (symbol.kind) {
			case 'header':
			case 'headerUnion':
			case 'struct':
			case 'typedef':
			case 'newtype':
				return 'type' as const;
			case 'enum':
				return 'enum' as const;
			case 'extern':
				return 'interface' as const;
			case 'parser':
			case 'parserType':
			case 'control':
			case 'controlType':
			case 'package':
				return 'class' as const;
			case 'state':
				return 'parserState' as const;
			case 'table':
				return 'table' as const;
			case 'action':
				return 'action' as const;
			case 'method':
				return 'method' as const;
			case 'function':
				return 'function' as const;
			case 'field':
				return 'property' as const;
			case 'parameter':
				return 'parameter' as const;
			case 'enumMember':
			case 'error':
				return 'enumMember' as const;
			case 'matchKind':
				return 'matchKind' as const;
			case 'typeParam':
				return 'typeParameter' as const;
			case 'constant':
			case 'variable':
				return 'variable' as const;
			case 'instance':
				return 'variable' as const;
			case 'valueSet':
				return 'variable' as const;
			default:
				return undefined;
		}
	})();

	if (!name) return undefined;

	// A match kind only reads as one in the key list; elsewhere it is a name.
	if (name === 'matchKind' && reference.role !== 'read' && reference.role !== 'declaration') {
		return TYPE_INDEX.get('enumMember');
	}

	return TYPE_INDEX.get(name);
}

function isDeprecated(symbol: Sym): boolean {
	const annotations = (symbol.node as { annotations?: Array<{ name: { text: string } }> }).annotations;
	return annotations?.some((annotation) => annotation.name.text === 'deprecated') ?? false;
}
