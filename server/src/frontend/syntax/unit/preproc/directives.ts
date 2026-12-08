import { lex, type LexProblem } from '../lexer/lexer.js';
import { T, type Span, type Token } from '../lexer/token.js';
import type { IncludeDirective, MacroDef, PreprocProblem, ReportProblem } from './types.js';

/** A parsed directive's text: its name and what follows, with the offset of that text in the unit. */
export interface DirectiveText {
	readonly name: string;
	readonly args: string;
	readonly argOffset: number;
	readonly span: Span;
}

/** An identifier after optional whitespace; group 1 is the identifier. */
const LEADING_NAME = /^\s*([A-Za-z_][A-Za-z0-9_]*)/;

export function splitDirective(text: string, span: Span): DirectiveText {
	const body = text.replace(/^\s*#\s*/, '');
	const hashLength = text.length - body.length;
	const name = LEADING_NAME.exec(body)?.[1] ?? '';
	return {
		name,
		args: body.slice(name.length),
		argOffset: span.start + hashLength + name.length,
		span
	};
}

/** The identifier at the start of the directive's arguments (`#ifdef X`, `#undef X`). */
export function firstName(args: string): string | undefined {
	return LEADING_NAME.exec(args)?.[1];
}

/** `#include <file>` or `"file"`; also `#include MACRO` when the macro expands to one. */
export function parseInclude(
	{ args, argOffset, span }: DirectiveText,
	macros: ReadonlyMap<string, MacroDef>
): IncludeDirective | string {
	const macroName = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(args)?.[1];
	const macroBody = macroName ? macros.get(macroName)?.bodyText : undefined;
	// Padding keeps the file name's offset where it would be in the expanded text.
	const text = macroBody === undefined ? args : macroBody.padStart(args.length);
	const angleMatch = /^\s*<([^>]*)>/.exec(text);
	const match = angleMatch ?? /^\s*"([^"]*)"/.exec(text);
	if (!match) {
		return '`#include` expects `<file>` or `"file"`.';
	}
	const target = match[1]!;
	// The match ends with the closing delimiter, hence the -1.
	const targetStart = argOffset + match[0].length - target.length - 1;
	return {
		target,
		isAngled: angleMatch !== null,
		span,
		targetSpan: { start: targetStart, end: targetStart + target.length }
	};
}

/** A lexer error at `offset` in the unit. */
export function syntaxProblem({ span, message }: LexProblem, offset: number): PreprocProblem {
	return { span: { start: span.start + offset, end: span.end + offset }, message, severity: 'error', code: 'syntax' };
}

/** The tokens of directive text found at `offset` in the unit, without EOF; lexer errors are reported there. */
export function lexDirectiveText(text: string, offset: number, report: ReportProblem): Token[] {
	const { tokens, problems } = lex(text);
	problems.forEach((d) => report(syntaxProblem(d, offset)));
	return tokens.filter((t) => t.kind !== T.EOF);
}

/** `#define NAME body` or `#define NAME(a, b) body`; the `(` must touch the name. */
export function parseDefine({ args, argOffset, span }: DirectiveText, report: ReportProblem): MacroDef | string {
	const nameMatch = LEADING_NAME.exec(args);
	if (!nameMatch) {
		return '`#define` expects a macro name.';
	}
	const name = nameMatch[1]!;
	const nameStart = argOffset + nameMatch[0].length - name.length;
	let rest = args.slice(nameMatch[0].length);
	let restOffset = argOffset + nameMatch[0].length;

	let params: string[] | undefined;
	if (rest.startsWith('(')) {
		const close = rest.indexOf(')');
		if (close === -1) {
			return 'Unterminated parameter list in `#define`.';
		}
		const paramList = rest.slice(1, close).trim();
		params = paramList === '' ? [] : paramList.split(',').map((param) => param.trim());
		rest = rest.slice(close + 1);
		restOffset += close + 1;
	}

	const bodyText = rest.replace(/\\\r?\n/g, '\n').trim();
	// A line continuation before an error moves it left by the backslash; it still lands on the directive.
	const bodyOffset = restOffset + rest.length - rest.trimStart().length;
	return {
		name,
		...(params !== undefined ? { params } : {}),
		body: lexDirectiveText(bodyText, bodyOffset, report),
		nameSpan: { start: nameStart, end: nameStart + name.length },
		span,
		bodyText
	};
}
