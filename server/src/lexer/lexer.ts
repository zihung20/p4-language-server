import {
	KEYWORDS,
	T,
	type IntegerValue,
	type Span,
	type Token,
	type Trivia
} from './token.js';

export interface LexDiagnostic {
	readonly span: Span;
	readonly message: string;
}

export interface LexResult {
	readonly tokens: readonly Token[];
	readonly diagnostics: readonly LexDiagnostic[];
}

const CH_TAB = 9;
const CH_NL = 10;
const CH_CR = 13;
const CH_SPACE = 32;

function isDigit(c: number): boolean {
	return c >= 48 && c <= 57;
}

function isIdentStart(c: number): boolean {
	return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
}

function isIdentPart(c: number): boolean {
	return isIdentStart(c) || isDigit(c);
}

function isSpace(c: number): boolean {
	return c === CH_SPACE || c === CH_TAB || c === CH_NL || c === CH_CR || c === 11 || c === 12;
}

/**
 * Lexes P4 source into a flat token stream.
 *
 * Preprocessor directives are emitted as single `Directive` tokens spanning the
 * whole logical line (backslash continuations included); interpreting them is
 * the preprocessor's job, not the lexer's. Comments and whitespace are attached
 * to the following token as leading trivia, so the stream stays lossless: the
 * original text can be reconstructed from it exactly.
 */
export function lex(text: string): LexResult {
	const tokens: Token[] = [];
	const diagnostics: LexDiagnostic[] = [];
	const len = text.length;
	let pos = 0;

	while (true) {
		const { trivia, sawNewline } = scanTrivia();
		const start = pos;

		if (pos >= len) {
			tokens.push({
				kind: T.EOF,
				span: { start, end: start },
				text: '',
				leading: trivia,
				startsLine: true
			});
			break;
		}

		const token = scanToken(trivia, sawNewline || tokens.length === 0);
		tokens.push(token);
	}

	return { tokens, diagnostics };

	function scanTrivia(): { trivia: Trivia[]; sawNewline: boolean } {
		const trivia: Trivia[] = [];
		let sawNewline = false;

		while (pos < len) {
			const c = text.charCodeAt(pos);

			if (isSpace(c)) {
				const start = pos;
				while (pos < len && isSpace(text.charCodeAt(pos))) {
					if (text.charCodeAt(pos) === CH_NL) sawNewline = true;
					pos++;
				}
				trivia.push({ kind: 'whitespace', span: { start, end: pos }, text: text.slice(start, pos) });
				continue;
			}

			if (c === 47 /* / */ && pos + 1 < len) {
				const next = text.charCodeAt(pos + 1);

				if (next === 47 /* / */) {
					const start = pos;
					const isDoc = text.charCodeAt(pos + 2) === 47 && text.charCodeAt(pos + 3) !== 47;
					while (pos < len && text.charCodeAt(pos) !== CH_NL) pos++;
					trivia.push({
						kind: isDoc ? 'doc-comment' : 'line-comment',
						span: { start, end: pos },
						text: text.slice(start, pos)
					});
					continue;
				}

				if (next === 42 /* * */) {
					const start = pos;
					const isDoc = text.charCodeAt(pos + 2) === 42 && text.charCodeAt(pos + 3) !== 47;
					pos += 2;
					let closed = false;
					while (pos < len) {
						if (text.charCodeAt(pos) === CH_NL) sawNewline = true;
						if (text.charCodeAt(pos) === 42 && text.charCodeAt(pos + 1) === 47) {
							pos += 2;
							closed = true;
							break;
						}
						pos++;
					}
					if (!closed) {
						diagnostics.push({ span: { start, end: pos }, message: 'Unterminated block comment.' });
					}
					trivia.push({
						kind: isDoc ? 'doc-comment' : 'block-comment',
						span: { start, end: pos },
						text: text.slice(start, pos)
					});
					continue;
				}
			}

			break;
		}

		return { trivia, sawNewline };
	}

	function scanToken(leading: Trivia[], startsLine: boolean): Token {
		const start = pos;
		const c = text.charCodeAt(pos);

		// A `#` in the first non-whitespace position on a line starts a directive.
		if (c === 35 /* # */ && startsLine) {
			scanDirectiveLine();
			return make(T.Directive, start, leading, startsLine);
		}

		if (isIdentStart(c)) {
			while (pos < len && isIdentPart(text.charCodeAt(pos))) pos++;
			const word = text.slice(start, pos);
			if (word === '_') return make(T.Underscore, start, leading, startsLine);
			const keyword = KEYWORDS.get(word);
			return make(keyword ?? T.Identifier, start, leading, startsLine);
		}

		if (isDigit(c)) {
			const value = scanNumber(start);
			return make(T.Integer, start, leading, startsLine, value);
		}

		if (c === 34 /* " */) {
			pos++;
			let value = '';
			while (pos < len) {
				const ch = text.charCodeAt(pos);
				if (ch === 34) {
					pos++;
					return make(T.String, start, leading, startsLine, value);
				}
				if (ch === CH_NL) break;
				if (ch === 92 /* \ */ && pos + 1 < len) {
					pos++;
					value += unescape(text[pos]!);
					pos++;
					continue;
				}
				value += text[pos];
				pos++;
			}
			diagnostics.push({ span: { start, end: pos }, message: 'Unterminated string literal.' });
			return make(T.String, start, leading, startsLine, value);
		}

		return scanPunctuation(start, leading, startsLine);
	}

	function scanDirectiveLine(): void {
		while (pos < len) {
			const ch = text.charCodeAt(pos);
			if (ch === 92 /* \ */) {
				// A backslash-newline continues the directive onto the next line.
				let peek = pos + 1;
				if (text.charCodeAt(peek) === CH_CR) peek++;
				if (text.charCodeAt(peek) === CH_NL) {
					pos = peek + 1;
					continue;
				}
			}
			if (ch === CH_NL) break;
			// Comments inside a directive still end at the line, so no special case.
			pos++;
		}
	}

	function scanNumber(start: number): IntegerValue {
		// Optional width prefix: `<decimal>w` or `<decimal>s`.
		let width: number | undefined;
		let signed = false;

		const widthStart = pos;
		while (pos < len && (isDigit(text.charCodeAt(pos)) || text.charCodeAt(pos) === 95)) pos++;
		const widthText = text.slice(widthStart, pos).replace(/_/g, '');
		const marker = text.charCodeAt(pos);

		if ((marker === 119 /* w */ || marker === 115 /* s */) && widthText.length > 0) {
			// Guard against `0w` being confused with a hex prefix; a width must be
			// followed by an actual value.
			const after = text.charCodeAt(pos + 1);
			if (isDigit(after) || after === 43 /* + */ || after === 45 /* - */) {
				width = Number(widthText);
				signed = marker === 115;
				pos++;
				const magnitude = scanUnsignedValue();
				return { width, signed, value: magnitude };
			}
		}

		// No width prefix: rewind and read the value from the start.
		pos = start;
		const value = scanUnsignedValue();
		return { signed: false, value };
	}

	function scanUnsignedValue(): bigint {
		let negative = false;
		if (text.charCodeAt(pos) === 45 /* - */) {
			negative = true;
			pos++;
		} else if (text.charCodeAt(pos) === 43 /* + */) {
			pos++;
		}

		const start = pos;
		let radix = 10;

		if (text.charCodeAt(pos) === 48 /* 0 */) {
			const marker = text.charCodeAt(pos + 1);
			if (marker === 120 || marker === 88) radix = 16;
			else if (marker === 111 || marker === 79) radix = 8;
			else if (marker === 98 || marker === 66) radix = 2;
			else if (marker === 100 || marker === 68) radix = 10;
			if (radix !== 10 || marker === 100 || marker === 68) pos += 2;
		}

		const digitsStart = pos;
		while (pos < len) {
			const ch = text.charCodeAt(pos);
			if (ch === 95) {
				pos++;
				continue;
			}
			if (!isRadixDigit(ch, radix)) break;
			pos++;
		}

		const digits = text.slice(digitsStart, pos).replace(/_/g, '');
		if (digits.length === 0) {
			diagnostics.push({ span: { start, end: pos }, message: 'Integer literal has no digits.' });
			return 0n;
		}

		const prefix = radix === 16 ? '0x' : radix === 8 ? '0o' : radix === 2 ? '0b' : '';
		let magnitude: bigint;
		try {
			magnitude = BigInt(prefix + digits);
		} catch {
			diagnostics.push({ span: { start, end: pos }, message: 'Malformed integer literal.' });
			magnitude = 0n;
		}
		return negative ? -magnitude : magnitude;
	}

	function isRadixDigit(ch: number, radix: number): boolean {
		if (radix === 16) {
			return isDigit(ch) || (ch >= 97 && ch <= 102) || (ch >= 65 && ch <= 70);
		}
		if (radix === 8) return ch >= 48 && ch <= 55;
		if (radix === 2) return ch === 48 || ch === 49;
		return isDigit(ch);
	}

	function scanPunctuation(start: number, leading: Trivia[], startsLine: boolean): Token {
		const c = text.charCodeAt(pos);
		const c1 = pos + 1 < len ? text.charCodeAt(pos + 1) : -1;
		const c2 = pos + 2 < len ? text.charCodeAt(pos + 2) : -1;

		const emit = (kind: T, width: number): Token => {
			pos += width;
			return make(kind, start, leading, startsLine);
		};

		switch (c) {
			case 40: return emit(T.LParen, 1);
			case 41: return emit(T.RParen, 1);
			case 123:
				// `{#}` is a single lexical unit: the invalid-header expression.
				if (c1 === 35 /* # */ && c2 === 125 /* } */) return emit(T.InvalidHeader, 3);
				return emit(T.LBrace, 1);
			case 125: return emit(T.RBrace, 1);
			case 91: return emit(T.LBracket, 1);
			case 93: return emit(T.RBracket, 1);
			case 59: return emit(T.Semicolon, 1);
			case 44: return emit(T.Comma, 1);
			case 58: return emit(T.Colon, 1);
			case 63: return emit(T.Question, 1);
			case 64: return emit(T.At, 1);
			case 126: return emit(T.Tilde, 1);
			case 94: return emit(T.Caret, 1);
			case 42: return emit(T.Star, 1);
			case 47: return emit(T.Slash, 1);
			case 37: return emit(T.Percent, 1);

			case 46: // .
				if (c1 === 46 && c2 === 46) return emit(T.DotDotDot, 3);
				return c1 === 46 ? emit(T.DotDot, 2) : emit(T.Dot, 1);

			case 43: // +
				return c1 === 43 ? emit(T.PlusPlus, 2) : emit(T.Plus, 1);

			case 45: // -
				return emit(T.Minus, 1);

			case 61: // =
				return c1 === 61 ? emit(T.Eq, 2) : emit(T.Assign, 1);

			case 33: // !
				return c1 === 61 ? emit(T.Ne, 2) : emit(T.Bang, 1);

			case 60: // <
				if (c1 === 60) return emit(T.Shl, 2);
				if (c1 === 61) return emit(T.Le, 2);
				return emit(T.Lt, 1);

			case 62: // >
				// `>>` is lexed as a single token; the parser splits it when it needs
				// two closing angle brackets, as in `tuple<bit<8>, bit<8>>`.
				if (c1 === 62) return emit(T.Shr, 2);
				if (c1 === 61) return emit(T.Ge, 2);
				return emit(T.Gt, 1);

			case 38: // &
				if (c1 === 38 && c2 === 38) return emit(T.Mask, 3);
				if (c1 === 38) return emit(T.AndAnd, 2);
				return emit(T.Amp, 1);

			case 124: // |
				if (c1 === 124) return emit(T.OrOr, 2);
				if (c1 === 43 && c2 === 124) return emit(T.PlusSat, 3);
				if (c1 === 45 && c2 === 124) return emit(T.MinusSat, 3);
				return emit(T.Pipe, 1);

			default: {
				pos++;
				diagnostics.push({
					span: { start, end: pos },
					message: `Unexpected character ${JSON.stringify(text.slice(start, pos))}.`
				});
				return make(T.Unknown, start, leading, startsLine);
			}
		}
	}

	function make(
		kind: T,
		start: number,
		leading: Trivia[],
		startsLine: boolean,
		value?: IntegerValue | string
	): Token {
		const token: Token = {
			kind,
			span: { start, end: pos },
			text: text.slice(start, pos),
			leading,
			startsLine,
			...(value !== undefined ? { value } : {})
		};
		return token;
	}
}

function unescape(ch: string): string {
	switch (ch) {
		case 'n': return '\n';
		case 't': return '\t';
		case 'r': return '\r';
		case '0': return '\0';
		case '\\': return '\\';
		case '"': return '"';
		default: return ch;
	}
}
