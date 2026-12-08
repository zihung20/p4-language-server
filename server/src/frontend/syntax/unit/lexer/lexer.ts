import { CH, isDigit, isIdentPart, isIdentStart, isRadixDigit, isSpace, RADIX, unescape } from './chars.js';
import { matchPunctuation } from './punctuation.js';
import { KEYWORDS, T, type IntegerValue, type Span, type Token, type Trivia } from './token.js';

export interface LexProblem {
	readonly span: Span;
	readonly message: string;
}

export interface LexResult {
	readonly tokens: readonly Token[];
	readonly problems: readonly LexProblem[];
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
	return { tokens, problems: scanner.problems };
}

class Scanner {
	readonly problems: LexProblem[] = [];
	private pos = 0;
	private sawNewline = false;
	/** The value of the integer or string literal just scanned. */
	private pendingValue: IntegerValue | string | undefined;

	constructor(private readonly text: string) {}

	next(isFirstToken: boolean): Token {
		this.sawNewline = false;
		this.pendingValue = undefined;
		const leading = this.scanTrivia();
		const startsLine = this.sawNewline || isFirstToken;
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

	private charCode(at = this.pos): number {
		return this.text.charCodeAt(at);
	}

	private report(start: number, message: string): void {
		this.problems.push({ span: { start, end: this.pos }, message });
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
		const c = this.charCode();
		if (isSpace(c)) {
			while (isSpace(this.charCode())) {
				this.advanceTrackingLines();
			}
			return 'whitespace';
		}
		if (c !== CH.slash) {
			return undefined;
		}
		if (this.charCode(this.pos + 1) === CH.slash) {
			return this.scanLineComment();
		}
		if (this.charCode(this.pos + 1) === CH.star) {
			return this.scanBlockComment();
		}
		return undefined;
	}

	private advanceTrackingLines(): void {
		if (this.charCode() === CH.newline) {
			this.sawNewline = true;
		}
		this.pos++;
	}

	/** `///` is a doc comment; `////` is a line of slashes, not one. */
	private scanLineComment(): Trivia['kind'] {
		const isDoc = this.text.startsWith('///', this.pos) && !this.text.startsWith('////', this.pos);
		while (this.pos < this.text.length && this.charCode() !== CH.newline) {
			this.pos++;
		}
		return isDoc ? 'doc-comment' : 'line-comment';
	}

	private scanBlockComment(): Trivia['kind'] {
		const start = this.pos;
		const isDoc = this.text.startsWith('/**', this.pos) && !this.text.startsWith('/**/', this.pos);
		this.pos += 2;
		const closeAt = this.text.indexOf('*/', this.pos);
		const isTerminated = closeAt !== -1;
		const bodyEnd = isTerminated ? closeAt : this.text.length;
		while (this.pos < bodyEnd) {
			this.advanceTrackingLines();
		}
		if (!isTerminated) {
			this.report(start, 'Unterminated block comment.');
		} else {
			this.pos += 2;
		}
		return isDoc ? 'doc-comment' : 'block-comment';
	}

	private scanToken(startsLine: boolean): T {
		const start = this.pos;
		const c = this.charCode();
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
			const [kind, length] = punctuation;
			this.pos += length;
			return kind;
		}
		// Not reported: a free-form annotation body may hold any character, and the parser reports one anywhere else.
		this.pos++;
		return T.Unknown;
	}

	private scanWord(start: number): T {
		while (isIdentPart(this.charCode())) {
			this.pos++;
		}
		const word = this.text.slice(start, this.pos);
		return word === '_' ? T.Underscore : (KEYWORDS.get(word) ?? T.Identifier);
	}

	/** To the end of the line; a backslash-newline continues it onto the next. */
	private scanDirectiveLine(): T {
		while (this.pos < this.text.length && this.charCode() !== CH.newline) {
			const afterBackslash = this.charCode(this.pos + 1) === CH.carriageReturn ? this.pos + 2 : this.pos + 1;
			const isContinuation = this.charCode() === CH.backslash && this.charCode(afterBackslash) === CH.newline;
			this.pos = isContinuation ? afterBackslash + 1 : this.pos + 1;
		}
		return T.Directive;
	}

	private scanString(start: number): T {
		this.pos++;
		let value = '';
		while (this.pos < this.text.length && this.charCode() !== CH.newline) {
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
		while (isDigit(this.charCode()) || this.charCode() === CH.underscore) {
			this.pos++;
		}
		const widthText = this.text.slice(start, this.pos).replace(/_/g, '');
		const marker = this.charCode();
		const afterMarker = this.charCode(this.pos + 1);
		// A width must be followed by a value, so `0w` alone is not one.
		const hasWidth = (marker === CH.lowerW || marker === CH.lowerS) && widthText.length > 0;
		const valueFollows = isDigit(afterMarker) || afterMarker === CH.plus || afterMarker === CH.minus;
		if (hasWidth && valueFollows) {
			this.pos++;
			const value = this.scanUnsignedValue();
			return { width: Number(widthText), signed: marker === CH.lowerS, value };
		}
		this.pos = start;
		return { signed: false, value: this.scanUnsignedValue() };
	}

	private scanUnsignedValue(): bigint {
		const negative = this.charCode() === CH.minus;
		if (negative || this.charCode() === CH.plus) {
			this.pos++;
		}
		const start = this.pos;
		const radix = this.scanRadixPrefix();
		const digitsStart = this.pos;
		while (this.charCode() === CH.underscore || isRadixDigit(this.charCode(), radix)) {
			this.pos++;
		}
		const digits = this.text.slice(digitsStart, this.pos).replace(/_/g, '');
		if (digits.length === 0) {
			this.report(start, 'Integer literal has no digits.');
			return 0n;
		}
		try {
			const prefix = RADIX_PREFIX[radix] ?? '';
			const magnitude = BigInt(prefix + digits);
			return negative ? -magnitude : magnitude;
		} catch {
			this.report(start, 'Malformed integer literal.');
			return 0n;
		}
	}

	/** Skips `0x`, `0o`, `0b` or `0d` and returns the radix it names. */
	private scanRadixPrefix(): number {
		if (this.charCode() !== CH.zero) {
			return RADIX.decimal;
		}
		const marker = this.text[this.pos + 1]?.toLowerCase() ?? '';
		const radix = RADIX_MARKERS[marker];
		if (radix) {
			this.pos += 2;
		}
		return radix ?? RADIX.decimal;
	}
}

const RADIX_MARKERS: Readonly<Record<string, number>> = {
	x: RADIX.hex,
	o: RADIX.octal,
	b: RADIX.binary,
	d: RADIX.decimal
};
const RADIX_PREFIX: Readonly<Record<number, string>> = { [RADIX.hex]: '0x', [RADIX.octal]: '0o', [RADIX.binary]: '0b' };

function shiftSpan(span: Span, base: number): Span {
	return { start: span.start + base, end: span.end + base };
}

/** Moves lexed tokens to `base` in a unit's offset space. */
export function shiftTokens(tokens: readonly Token[], base: number): readonly Token[] {
	if (base === 0) {
		return tokens;
	}
	return tokens.map((token) => ({
		...token,
		span: shiftSpan(token.span, base),
		leading: token.leading.map((trivia) => ({ ...trivia, span: shiftSpan(trivia.span, base) }))
	}));
}
