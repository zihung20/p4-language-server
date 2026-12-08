import { CH, isDigit, isIdentPart, isIdentStart, isRadixDigit, isSpace, unescape } from './chars.js';
import { matchPunctuation } from './punctuation.js';
import { KEYWORDS, T, type IntegerValue, type Span, type Token, type Trivia } from './token.js';

interface LexDiagnostic {
	readonly span: Span;
	readonly message: string;
}

export interface LexResult {
	readonly tokens: readonly Token[];
	readonly diagnostics: readonly LexDiagnostic[];
}

/**
 * Lexes P4 source into a flat token stream. Comments and whitespace are kept as
 * leading trivia of the next token, so the text can be rebuilt exactly. A
 * directive is one `Directive` token for its whole logical line; the
 * preprocessor interprets it.
 */
export function lex(text: string): LexResult {
	const scanner = new Scanner(text);
	const tokens: Token[] = [];
	for (;;) {
		const token = scanner.next(tokens.length === 0);
		tokens.push(token);
		if (token.kind === T.EOF) {
			break;
		}
	}
	return { tokens, diagnostics: scanner.diagnostics };
}

class Scanner {
	readonly diagnostics: LexDiagnostic[] = [];
	private pos = 0;
	private sawNewline = false;
	/** The value of the integer or string literal just scanned. */
	private pendingValue: IntegerValue | string | undefined;

	constructor(private readonly text: string) {}

	next(first: boolean): Token {
		this.sawNewline = false;
		this.pendingValue = undefined;
		const leading = this.scanTrivia();
		const startsLine = this.sawNewline || first;
		const start = this.pos;
		const kind = this.pos >= this.text.length ? T.EOF : this.scanToken(startsLine);
		const value = this.pendingValue;
		return {
			kind,
			span: { start, end: this.pos },
			text: this.text.slice(start, this.pos),
			leading,
			startsLine: kind === T.EOF || startsLine,
			...(value !== undefined ? { value } : {})
		};
	}

	private code(at = this.pos): number {
		return this.text.charCodeAt(at);
	}

	private report(start: number, message: string): void {
		this.diagnostics.push({ span: { start, end: this.pos }, message });
	}

	private scanTrivia(): Trivia[] {
		const trivia: Trivia[] = [];
		for (;;) {
			const start = this.pos;
			const kind = this.scanOneTrivia();
			if (!kind) {
				return trivia;
			}
			trivia.push({ kind, span: { start, end: this.pos }, text: this.text.slice(start, this.pos) });
		}
	}

	private scanOneTrivia(): Trivia['kind'] | undefined {
		const c = this.code();
		if (isSpace(c)) {
			while (isSpace(this.code())) {
				this.advanceTrackingLines();
			}
			return 'whitespace';
		}
		if (c !== CH.slash) {
			return undefined;
		}
		if (this.code(this.pos + 1) === CH.slash) {
			return this.scanLineComment();
		}
		if (this.code(this.pos + 1) === CH.star) {
			return this.scanBlockComment();
		}
		return undefined;
	}

	private advanceTrackingLines(): void {
		if (this.code() === CH.newline) {
			this.sawNewline = true;
		}
		this.pos++;
	}

	/** `///` is a doc comment; `////` is a line of slashes, not one. */
	private scanLineComment(): Trivia['kind'] {
		const isDoc = this.code(this.pos + 2) === CH.slash && this.code(this.pos + 3) !== CH.slash;
		while (this.pos < this.text.length && this.code() !== CH.newline) {
			this.pos++;
		}
		return isDoc ? 'doc-comment' : 'line-comment';
	}

	private scanBlockComment(): Trivia['kind'] {
		const start = this.pos;
		const isDoc = this.code(this.pos + 2) === CH.star && this.code(this.pos + 3) !== CH.slash;
		this.pos += 2;
		const end = this.text.indexOf('*/', this.pos);
		while (this.pos < (end === -1 ? this.text.length : end)) {
			this.advanceTrackingLines();
		}
		if (end === -1) {
			this.report(start, 'Unterminated block comment.');
		} else {
			this.pos += 2;
		}
		return isDoc ? 'doc-comment' : 'block-comment';
	}

	private scanToken(startsLine: boolean): T {
		const start = this.pos;
		const c = this.code();
		// A `#` first on a line starts a directive.
		if (c === CH.hash && startsLine) {
			return this.scanDirectiveLine();
		}
		if (isIdentStart(c)) {
			return this.scanWord(start);
		}
		if (isDigit(c)) {
			this.pendingValue = this.scanNumber(start);
			return T.Integer;
		}
		if (c === CH.quote) {
			return this.scanString(start);
		}
		const punctuation = matchPunctuation(this.text, this.pos);
		if (punctuation) {
			this.pos += punctuation[1];
			return punctuation[0];
		}
		this.pos++;
		this.report(start, `Unexpected character ${JSON.stringify(this.text.slice(start, this.pos))}.`);
		return T.Unknown;
	}

	private scanWord(start: number): T {
		while (isIdentPart(this.code())) {
			this.pos++;
		}
		const word = this.text.slice(start, this.pos);
		return word === '_' ? T.Underscore : (KEYWORDS.get(word) ?? T.Identifier);
	}

	/** To the end of the line; a backslash-newline continues it onto the next. */
	private scanDirectiveLine(): T {
		while (this.pos < this.text.length && this.code() !== CH.newline) {
			const afterBackslash = this.code(this.pos + 1) === CH.carriageReturn ? this.pos + 2 : this.pos + 1;
			this.pos = this.code() === CH.backslash && this.code(afterBackslash) === CH.newline ? afterBackslash + 1 : this.pos + 1;
		}
		return T.Directive;
	}

	private scanString(start: number): T {
		this.pos++;
		let value = '';
		while (this.pos < this.text.length && this.code() !== CH.newline) {
			const ch = this.text[this.pos]!;
			this.pos++;
			if (ch === '"') {
				this.pendingValue = value;
				return T.String;
			}
			if (ch === '\\' && this.pos < this.text.length) {
				value += unescape(this.text[this.pos++]!);
			} else {
				value += ch;
			}
		}
		this.report(start, 'Unterminated string literal.');
		this.pendingValue = value;
		return T.String;
	}

	/** An integer, optionally with a width prefix: `8w255`, `16s-1`, `0xff`. */
	private scanNumber(start: number): IntegerValue {
		while (isDigit(this.code()) || this.code() === CH.underscore) {
			this.pos++;
		}
		const widthText = this.text.slice(start, this.pos).replace(/_/g, '');
		const marker = this.code();
		const after = this.code(this.pos + 1);
		// A width must be followed by a value, so `0w` alone is not one.
		const hasWidth = (marker === CH.lowerW || marker === CH.lowerS) && widthText.length > 0;
		const valueFollows = isDigit(after) || after === CH.plus || after === CH.minus;
		if (hasWidth && valueFollows) {
			this.pos++;
			return { width: Number(widthText), signed: marker === CH.lowerS, value: this.scanUnsignedValue() };
		}
		this.pos = start;
		return { signed: false, value: this.scanUnsignedValue() };
	}

	private scanUnsignedValue(): bigint {
		const negative = this.code() === CH.minus;
		if (negative || this.code() === CH.plus) {
			this.pos++;
		}
		const start = this.pos;
		const radix = this.scanRadixPrefix();
		const digitsStart = this.pos;
		while (this.code() === CH.underscore || isRadixDigit(this.code(), radix)) {
			this.pos++;
		}
		const digits = this.text.slice(digitsStart, this.pos).replace(/_/g, '');
		if (digits.length === 0) {
			this.report(start, 'Integer literal has no digits.');
			return 0n;
		}
		try {
			const magnitude = BigInt((RADIX_PREFIX[radix] ?? '') + digits);
			return negative ? -magnitude : magnitude;
		} catch {
			this.report(start, 'Malformed integer literal.');
			return 0n;
		}
	}

	/** Skips `0x`, `0o`, `0b` or `0d` and returns the radix it names. */
	private scanRadixPrefix(): number {
		if (this.code() !== CH.zero) {
			return 10;
		}
		const radix = RADIX_MARKERS[this.text[this.pos + 1]?.toLowerCase() ?? ''];
		if (radix) {
			this.pos += 2;
		}
		return radix ?? 10;
	}
}

const RADIX_MARKERS: Readonly<Record<string, number>> = { x: 16, o: 8, b: 2, d: 10 };
const RADIX_PREFIX: Readonly<Record<number, string>> = { 16: '0x', 8: '0o', 2: '0b' };
