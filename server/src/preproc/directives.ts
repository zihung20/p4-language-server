import { lex } from '../lexer/lexer.js';
import { T, type Span } from '../lexer/token.js';
import type { IncludeDirective, MacroDef } from './types.js';

/** A parsed directive's text: its name and what follows, with the offset of that text in the unit. */
export interface DirectiveText {
	readonly name: string;
	readonly args: string;
	readonly argOffset: number;
	readonly span: Span;
}

export function splitDirective(text: string, span: Span): DirectiveText {
	const body = text.replace(/^\s*#\s*/, '');
	const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(body)?.[0] ?? '';
	return { name, args: body.slice(name.length), argOffset: span.start + (text.length - body.length) + name.length, span };
}

/** The identifier at the start of the directive's arguments (`#ifdef X`, `#undef X`). */
export function firstName(args: string): string | undefined {
	return /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(args)?.[1];
}

/** `#include <file>` or `"file"`; also `#include MACRO` when the macro expands to one. */
export function parseInclude({ args, argOffset, span }: DirectiveText, macros: ReadonlyMap<string, MacroDef>): IncludeDirective | string {
	const macroName = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(args)?.[1];
	const macroBody = macroName ? macros.get(macroName)?.bodyText : undefined;
	// Padding keeps the file name's offset where it would be in the expanded text.
	const text = macroBody === undefined ? args : ' '.repeat(Math.max(0, args.length - macroBody.length)) + macroBody;
	const angle = /^\s*<([^>]*)>/.exec(text);
	const match = angle ?? /^\s*"([^"]*)"/.exec(text);
	if (!match) {
		return '`#include` expects `<file>` or `"file"`.';
	}
	const target = match[1]!;
	// -1 skips the opening delimiter.
	const targetStart = argOffset + match[0].length - target.length - 1;
	return { target, system: angle !== null, span, targetSpan: { start: targetStart, end: targetStart + target.length } };
}

/** `#define NAME body` or `#define NAME(a, b) body`; the `(` must touch the name. */
export function parseDefine({ args, argOffset, span }: DirectiveText): MacroDef | string {
	const nameMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(args);
	if (!nameMatch) {
		return '`#define` expects a macro name.';
	}
	const name = nameMatch[1]!;
	const nameStart = argOffset + nameMatch[0].length - name.length;
	let rest = args.slice(nameMatch[0].length);

	let params: string[] | undefined;
	if (rest.startsWith('(')) {
		const close = rest.indexOf(')');
		if (close === -1) {
			return 'Unterminated parameter list in `#define`.';
		}
		const inner = rest.slice(1, close).trim();
		params = inner === '' ? [] : inner.split(',').map((p) => p.trim());
		rest = rest.slice(close + 1);
	}

	const bodyText = rest.replace(/\\\r?\n/g, '\n').trim();
	return {
		name,
		...(params !== undefined ? { params } : {}),
		body: lex(bodyText).tokens.filter((t) => t.kind !== T.EOF),
		nameSpan: { start: nameStart, end: nameStart + name.length },
		span,
		bodyText
	};
}
