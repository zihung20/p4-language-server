import * as path from 'node:path';
import { MarkupKind, type Hover } from 'vscode-languageserver';
import { type Analysis, isKeyword, signatureOf, type Span, type Sym, T } from '../../frontend/index.js';
import { relativePosix, uriBasename, uriToPath } from '../../files/index.js';
import { rangeOf } from '../locations.js';
import { tokenAt, type Cursor } from '../cursor.js';
import { BUILTIN_METHOD_DOCS, curatedDoc, docParts } from '../knowledge/builtinDocs.js';
import { specBody, specKeyOf, specLink } from '../knowledge/specDocs.js';
import { symbolFacts } from './facts.js';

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

const RESOLVERS: readonly ((cursor: Cursor) => Hover | undefined)[] = [
	includeHover,
	declaredNameHover,
	macroHover,
	builtinHover,
	keywordHover
];

/** An `#include`: the file it resolves to, or where it was looked for. */
function includeHover({ analysis, offset }: Cursor): Hover | undefined {
	const include = analysis.includeAt(offset);
	if (!include) {
		return undefined;
	}
	const directive = include.isAngled ? `#include <${include.target}>` : `#include "${include.target}"`;
	const parts: string[] = [codeBlock(directive)];

	if (include.uri) {
		parts.push(`Resolves to \`${uriToPath(include.uri) ?? include.uri}\`.`);
	} else {
		parts.push('**Not found.** Searched:');
		parts.push(include.searched.map((path) => `- \`${path}\``).join('\n'));
	}

	return markdown(parts, include.targetSpan, analysis);
}

function declaredNameHover({ analysis, offset }: Cursor): Hover | undefined {
	const reference = analysis.referenceAt(offset);
	return reference?.symbol && symbolHover(analysis, reference.symbol, reference.span);
}

/** A macro use: what it expands to. */
function macroHover({ analysis, offset }: Cursor): Hover | undefined {
	const use = analysis.macroUseAt(offset);
	const macro = use && analysis.unit.macros.get(use.expansion.macro);
	if (!macro) {
		return undefined;
	}
	const define = codeBlock(`#define ${macro.name} ${macro.bodyText}`);
	return markdown([define, `Expands to \`${macro.bodyText}\`.`], use.span, analysis);
}

/** A name with no declaration that is still built in: `isValid`, `accept`. */
function builtinHover({ analysis, offset }: Cursor): Hover | undefined {
	const reference = analysis.referenceAt(offset);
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
	const parts = [`**\`${name}\`** — built-in`, ...docParts(builtin), specLink(name)];
	return markdown(parts, reference.span, analysis);
}

/** A keyword or contextual keyword, documented from the spec. */
function keywordHover({ analysis, offset, tokens }: Cursor): Hover | undefined {
	const token = tokenAt(tokens, offset);
	if (!token || (token.kind !== T.Identifier && !isKeyword(token.kind))) {
		return undefined;
	}
	const body = specBody(token.text);
	if (!body) {
		return undefined;
	}
	return markdown([`**\`${token.text}\`**`, body, specLink(token.text)], token.span, analysis);
}

/**
 * Most specific first: what the program says (declaration, doc comment, facts
 * such as a header's width), then the pack's notes (its `docs.json`) for
 * library symbols whose declarations are too terse, then the spec section.
 */
function symbolHover(analysis: Analysis, symbol: Sym, span: Span): Hover {
	const parts: string[] = [codeBlock(signatureOf(symbol))];

	if (symbol.doc) {
		parts.push(symbol.doc);
	}

	const facts = symbolFacts(symbol);
	if (facts.length > 0) {
		parts.push(facts.join('  \n'));
	}

	parts.push(...docParts(curatedDoc(analysis, symbol.name, symbol.owner?.name)));

	// Where it comes from, when that is not the file being hovered (which may
	// be any file of the unit, not only its entry).
	const hovered = analysis.map.fileAt(span.start)?.uri;
	if (hovered && symbol.uri !== hovered) {
		parts.push(`_Declared in \`${declaredIn(symbol, hovered)}\`._`);
	}

	parts.push(specLink(specKeyOf(symbol.kind)));
	return markdown(parts, span, analysis);
}

/**
 * As an `#include` from the hovered file would name it, so two files called
 * `resources.p4` stay apart. Library files keep their short, unique name.
 */
function declaredIn(symbol: Sym, hoveredUri: string): string {
	const from = uriToPath(hoveredUri);
	const to = uriToPath(symbol.uri);
	if (symbol.isLibrary || !from || !to) {
		return uriBasename(symbol.uri);
	}
	return relativePosix(path.dirname(from), to);
}

function builtinStateHover(analysis: Analysis, name: string, span: Span): Hover {
	const summary =
		name === 'accept'
			? 'The built-in state that ends parsing successfully. Control passes to the next pipeline stage.'
			: 'The built-in state that ends parsing with an error. The architecture decides what happens ' +
				'to the packet; in v1model it continues to ingress with `standard_metadata.parser_error` set.';
	return markdown([`**\`${name}\`** — built-in parser state`, summary, specLink(name)], span, analysis);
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
