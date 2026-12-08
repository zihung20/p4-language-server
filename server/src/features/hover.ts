import { MarkupKind, type Hover } from 'vscode-languageserver';
import { isKeyword, T, type Span } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';
import type { Analysis, ResolvedInclude } from '../analysis/analyzer.js';
import { uriBasename, uriToPath } from '../files/index.js';
import { rangeOf } from './locations.js';
import { tokenAt, type Cursor } from './cursor.js';
import { includeAt, referenceAt } from '../analysis/locate.js';
import { controlPlaneName } from '../analysis/controlPlane.js';
import { resolveAlias, typeToString, widthOf, type Sym } from '../analysis/model.js';
import { BUILTIN_METHOD_DOCS, curatedDoc } from '../knowledge/builtinDocs.js';
import { exprSource, signatureOf } from '../analysis/render.js';
import specDocs from '../knowledge/spec-docs.json';

interface SpecEntry {
	readonly title: string;
	readonly section?: string;
	readonly anchor: string;
	readonly body: string;
}

const SPEC: Readonly<Record<string, SpecEntry>> = specDocs as Readonly<Record<string, SpecEntry>>;
const SPEC_URL = 'https://p4.org/p4-spec/docs/P4-16-v1.2.5.html';

/**
 * The hover card for a position: an `#include`, a declared name, a macro use,
 * a built-in name, or a keyword, tried in that order (`RESOLVERS`).
 */
export function computeHover(cursor: Cursor): Hover | undefined {
	for (const resolve of RESOLVERS) {
		const hover = resolve(cursor);
		if (hover) {
			return hover;
		}
	}
	return undefined;
}

/** Tried in order; the first that recognises the position wins. */
const RESOLVERS: readonly ((cursor: Cursor) => Hover | undefined)[] = [
	({ analysis, offset }) => {
		const include = includeAt(analysis, offset);
		return include && includeHover(analysis, include);
	},
	({ analysis, offset }) => {
		const reference = referenceAt(analysis, offset);
		return reference?.symbol && symbolHover(analysis, reference.symbol, reference.span);
	},
	macroHover,
	builtinHover,
	keywordHover
];

/**
 * A macro use: what it expands to. The expansion provenance lives on the
 * preprocessed stream, not on the file's own tokens.
 */
function macroHover({ analysis, offset, tokens }: Cursor): Hover | undefined {
	if (!tokenAt(tokens, offset)) {
		return undefined;
	}
	const expanded = tokenAt(analysis.unit.tokens, offset);
	const macro = expanded?.expandedFrom && analysis.unit.macros.get(expanded.expandedFrom.macro);
	if (!expanded?.expandedFrom || !macro) {
		return undefined;
	}
	const define = codeBlock(`#define ${expanded.expandedFrom.macro} ${macro.bodyText}`);
	return markdown([define, `Expands to \`${macro.bodyText}\`.`], expanded.span, analysis);
}

/** A name with no declaration that is still built in: `isValid`, `accept`. */
function builtinHover({ analysis, offset }: Cursor): Hover | undefined {
	const reference = referenceAt(analysis, offset);
	if (!reference || reference.symbol) {
		return undefined;
	}
	const name = reference.name.text;
	if (name === 'accept' || name === 'reject') {
		return builtinStateHover(analysis, name, reference.span);
	}
	const builtin = BUILTIN_METHOD_DOCS[name];
	if (!builtin) {
		return undefined;
	}
	const parts = [`**\`${name}\`** — built-in`, builtin.summary, builtin.note ?? '', specLink(name)];
	return markdown(parts, reference.span, analysis);
}

/** A keyword or contextual keyword, documented from the spec. */
function keywordHover({ analysis, offset, tokens }: Cursor): Hover | undefined {
	const token = tokenAt(tokens, offset);
	if (!token || (token.kind !== T.Identifier && !isKeyword(token.kind))) {
		return undefined;
	}
	const entry = SPEC[token.text];
	return entry && markdown([`**\`${token.text}\`**`, entry.body, specLink(token.text)], token.span, analysis);
}

// ---------------------------------------------------------------- symbol hover

/**
 * Most specific first: what the program says (declaration, doc comment, facts
 * such as a header's width), then the pack's notes (its `docs.json`) for
 * library symbols whose declarations are too terse, then the spec section.
 */
function symbolHover(analysis: Analysis, symbol: Sym, span: Span): Hover {
	const parts: string[] = [codeBlock(signatureOf(symbol))];

	const facts = computedFacts(symbol);
	if (facts.length > 0) {
		parts.push(facts.join('  \n'));
	}

	if (symbol.doc) {
		parts.push(symbol.doc);
	}

	const curated = curatedDoc(analysis, symbol.name, symbol.owner?.name);
	if (curated) {
		parts.push(curated.summary);
		if (curated.note) {
			parts.push(curated.note);
		}
	}

	// Where it comes from, when that is not the file being hovered (which may
	// be any file of the unit, not only its entry).
	if (symbol.uri !== analysis.map.fileAt(span.start)?.uri) {
		parts.push(`_Declared in \`${uriBasename(symbol.uri)}\`._`);
	}

	const spec = specKeyFor(symbol);
	if (spec) {
		parts.push(specLink(spec));
	}

	return markdown(parts, span, analysis);
}

/**
 * Facts the source states only implicitly: widths, bit offsets, the
 * control-plane name, and the transitions into and out of a parser state.
 */
function computedFacts(symbol: Sym): string[] {
	switch (symbol.kind) {
		case 'header':
		case 'struct':
		case 'headerUnion':
			return [structSize(symbol)];
		case 'field':
			return fieldFacts(symbol);
		case 'parameter':
			return symbol.direction && symbol.direction !== 'none' ? [DIRECTION_FACTS[symbol.direction]] : [];
		case 'table':
			return [...tableFacts(symbol.node as ast.TableDecl), ...controlPlaneFact(symbol)];
		case 'action':
			return controlPlaneFact(symbol);
		case 'state':
			return stateFacts(symbol.node as ast.ParserState);
		case 'typedef':
		case 'newtype':
			return aliasFacts(symbol);
		case 'enum':
			return [plural(symbol.memberOrder?.length ?? 0, 'member')];
		default:
			return [];
	}
}

const DIRECTION_FACTS: Record<'in' | 'out' | 'inout', string> = {
	in: 'Read-only inside the block.',
	out: 'Write-only; its incoming value is undefined.',
	inout: 'Read and written; changes are visible to the caller.'
};

function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function structSize(symbol: Sym): string {
	const bits = widthOf(symbol.type ?? { kind: 'unknown' });
	const fields = plural(symbol.memberOrder?.length ?? 0, 'field');
	if (bits === undefined) {
		return `${fields}, variable width`;
	}
	const bytes = bits / 8;
	return `${fields}, ${Number.isInteger(bytes) ? `${plural(bits, 'bit')} (${plural(bytes, 'byte')})` : `${plural(bits, 'bit')} — **not byte-aligned**`}`;
}

function fieldFacts(symbol: Sym): string[] {
	const bits = symbol.type ? widthOf(symbol.type) : undefined;
	const pieces: string[] = [];
	if (bits !== undefined) {
		pieces.push(plural(bits, 'bit'));
	}
	if (symbol.bitOffset !== undefined) {
		pieces.push(`at bit offset ${symbol.bitOffset}`);
	}
	if (symbol.owner) {
		pieces.push(`in \`${symbol.owner.name}\``);
	}
	return pieces.length > 0 ? [pieces.join(', ')] : [];
}

function controlPlaneFact(symbol: Sym): string[] {
	const name = controlPlaneName(symbol);
	return name ? [`Control-plane name: \`${name}\``] : [];
}

function stateFacts(state: ast.ParserState): string[] {
	const targets = transitionTargets(state);
	if (targets.length > 0) {
		return [`Transitions to ${targets.map((t) => `\`${t}\``).join(', ')}`];
	}
	return state.transition ? [] : ['**No `transition` statement** — every state needs one.'];
}

function aliasFacts(symbol: Sym): string[] {
	const rendered = typeToString(resolveAlias(symbol.type ?? { kind: 'unknown' }));
	if (rendered === '?') {
		return [];
	}
	return [
		symbol.kind === 'typedef'
			? `Alias for \`${rendered}\`.`
			: `A distinct type with the same representation as \`${rendered}\`; assignments need an explicit cast.`
	];
}

function tableFacts(decl: ast.TableDecl): string[] {
	const facts: string[] = [];

	for (const property of decl.properties) {
		if (property.kind === 'KeyProperty') {
			const keys = property.elements.map((element) => `\`${exprSource(element.expr)}\`: \`${element.matchKind.text}\``);
			if (keys.length > 0) {
				facts.push(`Key: ${keys.join(', ')}`);
			}
		}
		if (property.kind === 'ActionsProperty') {
			const actions = property.actions.map((a) => `\`${a.name.text}\``);
			if (actions.length > 0) {
				facts.push(`Actions: ${actions.join(', ')}`);
			}
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'size') {
			facts.push(`Size: ${exprSource(property.value)}`);
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'default_action') {
			facts.push(`Default action: \`${exprSource(property.value)}\``);
		}
	}

	return facts;
}

function transitionTargets(state: ast.ParserState): string[] {
	const transition = state.transition;
	if (!transition) {
		return [];
	}
	if (transition.target && !transition.target.missing) {
		return [transition.target.text];
	}
	const targets = (transition.select?.cases ?? []).map((c) => c.target.text).filter((text) => text !== '');
	return [...new Set(targets)];
}

// ---------------------------------------------------------------- other hovers

function includeHover(analysis: Analysis, include: ResolvedInclude): Hover {
	const parts: string[] = [codeBlock(`#include ${include.system ? `<${include.target}>` : `"${include.target}"`}`)];

	if (include.uri) {
		parts.push(`Resolves to \`${uriToPath(include.uri) ?? include.uri}\`.`);
	} else {
		parts.push('**Not found.** Searched:');
		parts.push(include.searched.map((path) => `- \`${path}\``).join('\n'));
	}

	return markdown(parts, include.targetSpan, analysis);
}

function builtinStateHover(analysis: Analysis, name: string, span: Span): Hover {
	const summary =
		name === 'accept'
			? 'The built-in state that ends parsing successfully. Control passes to the next pipeline stage.'
			: 'The built-in state that ends parsing with an error. The architecture decides what happens ' +
				'to the packet; in v1model it continues to ingress with `standard_metadata.parser_error` set.';
	return markdown([`**\`${name}\`** — built-in parser state`, summary, specLink(name)], span, analysis);
}

// --------------------------------------------------------------------- helpers

function specKeyFor(symbol: Sym): string | undefined {
	const byKind: Partial<Record<Sym['kind'], string>> = {
		header: 'header',
		headerUnion: 'header_union',
		struct: 'struct',
		enum: 'enum',
		typedef: 'typedef',
		newtype: 'type',
		extern: 'extern',
		parser: 'parser',
		parserType: 'parser',
		control: 'control',
		controlType: 'control',
		package: 'package',
		action: 'action',
		table: 'table',
		state: 'state',
		matchKind: 'match_kind',
		valueSet: 'value_set'
	};
	const key = byKind[symbol.kind];
	return key && SPEC[key] ? key : undefined;
}

function specLink(key: string): string {
	const entry = SPEC[key];
	if (!entry) {
		return '';
	}
	const label = entry.section ? `§${entry.section} ${stripNumber(entry.title)}` : entry.title;
	return `_[${label}](${SPEC_URL}#${entry.anchor}) in the P4₁₆ specification._`;
}

function stripNumber(title: string): string {
	return title.replace(/^[0-9A-Z][0-9.]*\.\s*/, '');
}

function codeBlock(code: string): string {
	return ['```p4', code, '```'].join('\n');
}

function markdown(parts: readonly string[], span: Span, analysis: Analysis): Hover {
	return {
		contents: {
			kind: MarkupKind.Markdown,
			value: parts.filter((part) => part.trim().length > 0).join('\n\n')
		},
		range: rangeOf(analysis, span)
	};
}
