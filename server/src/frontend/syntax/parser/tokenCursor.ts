import { DECLARATION_START, T, TOKEN_NAMES, type Span, type Token } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';

export interface ParseError {
	readonly span: Span;
	readonly message: string;
}

/**
 * The parser's position in the token list, its errors, and the helpers every
 * grammar function uses. One instance per `parse()` call.
 */
export class TokenCursor {
	pos = 0;
	readonly errors: ParseError[] = [];
	/** Above zero while speculating; errors are not reported then. */
	private speculating = 0;

	constructor(public tokens: readonly Token[]) {}

	/** Looking past the end yields the final EOF token, so callers never see `undefined`. */
	peek(offset = 0): Token {
		const index = Math.min(this.pos + offset, this.tokens.length - 1);
		return this.tokens[index]!;
	}

	at(kind: T, offset = 0): boolean {
		return this.peek(offset).kind === kind;
	}

	atEnd(): boolean {
		return this.peek().kind === T.EOF;
	}

	/** Consumes a token the caller has checked is one of `spellings`, and returns its text as that spelling. */
	advanceOneOf<S extends string>(spellings: readonly [S, ...S[]]): S {
		const text = this.advance().text;
		return spellings.find((spelling) => spelling === text) ?? spellings[0];
	}

	advance(): Token {
		const token = this.peek();
		if (token.kind !== T.EOF) {
			this.pos++;
		}
		return token;
	}

	eat(kind: T): Token | undefined {
		return this.at(kind) ? this.advance() : undefined;
	}

	/**
	 * Parses `item` until `close` or the end; an item that consumes nothing is
	 * skipped, so a broken one cannot stall the loop.
	 */
	listUntil<R>(close: T, item: () => R | undefined): R[] {
		const items: R[] = [];
		while (!this.at(close) && !this.atEnd()) {
			const before = this.pos;
			const result = item();
			if (result !== undefined) {
				items.push(result);
			}
			if (this.pos === before) {
				this.advance();
			}
		}
		return items;
	}

	/** Parses `item`s separated by commas, stopping before `close`; a trailing comma is allowed. */
	commaList<R>(close: T, item: () => R): R[] {
		const items: R[] = [];
		do {
			if (this.at(close) || this.atEnd()) {
				break;
			}
			items.push(item());
		} while (this.eat(T.Comma));
		return items;
	}

	here(): number {
		return this.peek().span.start;
	}

	/** End of the most recently consumed token, for closing a node's span. */
	lastEnd(): number {
		return this.pos > 0 ? this.tokens[this.pos - 1]!.span.end : 0;
	}

	span(start: number): Span {
		return { start, end: Math.max(start, this.lastEnd()) };
	}

	error(message: string, at?: Span): void {
		if (this.speculating > 0) {
			return;
		}
		const target = at ?? this.peek().span;
		// One error per position is plenty; a cascade helps nobody.
		const last = this.errors[this.errors.length - 1];
		if (last && last.span.start === target.start) {
			return;
		}
		this.errors.push({ span: target, message });
	}

	expect(kind: T, context?: string): Token | undefined {
		if (this.at(kind)) {
			return this.advance();
		}
		const found = this.describe(this.peek());
		const where = context ? ` ${context}` : '';
		this.error(`Expected \`${TOKEN_NAMES.get(kind)}\`${where}, found \`${found}\`.`);
		return undefined;
	}

	describe(token: Token): string {
		return token.kind === T.EOF ? 'end of file' : token.text;
	}

	/**
	 * Runs `attempt`; keeps its result if it returns one, otherwise rewinds as if
	 * it never ran. This resolves the type/expression ambiguity without a symbol
	 * table.
	 */
	speculate<R>(attempt: () => R | undefined): R | undefined {
		const checkpoint = this.checkpoint();
		const result = this.muted(attempt);
		if (result === undefined) {
			this.rewindTo(checkpoint);
		}
		return result;
	}

	/** Like `speculate`, but always rewinds: a yes/no question about what is ahead. */
	lookahead<R>(attempt: () => R | undefined): R | undefined {
		const checkpoint = this.checkpoint();
		const result = this.muted(attempt);
		this.rewindTo(checkpoint);
		return result;
	}

	/**
	 * `>>` is one token, but two nested generics end with two `>`. Consume the
	 * first by replacing the `>>` with a `>` covering its second half.
	 */
	eatCloseAngle(): boolean {
		if (this.eat(T.Gt)) {
			return true;
		}
		if (!this.at(T.Shr)) {
			return false;
		}
		const shiftRight = this.peek();
		const secondHalf: Token = {
			...shiftRight,
			kind: T.Gt,
			text: '>',
			span: { start: shiftRight.span.start + 1, end: shiftRight.span.end },
			leading: []
		};
		this.tokens = [...this.tokens.slice(0, this.pos), secondHalf, ...this.tokens.slice(this.pos + 1)];
		return true;
	}

	/** Skips to a `stop` token or the next declaration, keeping brackets balanced. */
	skipAsErrorNode(start: number, stop: ReadonlySet<T>): ast.ErrorNode {
		const skipped: Token[] = [];
		let depth = 0;
		while (!this.atEnd()) {
			const kind = this.peek().kind;
			// A closing bracket at depth zero belongs to the enclosing construct.
			const endsHere = stop.has(kind) || DECLARATION_START.has(kind) || CLOSE_BRACKETS.has(kind);
			if (depth === 0 && endsHere) {
				break;
			}
			if (OPEN_BRACKETS.has(kind)) {
				depth++;
			}
			if (CLOSE_BRACKETS.has(kind)) {
				depth--;
			}
			skipped.push(this.advance());
		}
		return { kind: 'ErrorNode', span: this.span(start), skipped };
	}

	/**
	 * Reports a missing `;` at the end of the last token, not on the next line.
	 * Skipped when the statement already reported an error at or past that point.
	 */
	expectSemicolon(what = 'the statement'): void {
		if (this.eat(T.Semicolon) || this.speculating > 0) {
			return;
		}
		const end = this.lastEnd();
		const last = this.errors[this.errors.length - 1];
		if (last && last.span.start >= end) {
			return;
		}
		this.error(`Expected \`;\` to end ${what}.`, { start: end, end });
	}

	private checkpoint(): Checkpoint {
		return { pos: this.pos, errorCount: this.errors.length, tokens: this.tokens };
	}

	/** Runs `attempt` with errors muted; a throw counts as "no result". */
	private muted<R>(attempt: () => R | undefined): R | undefined {
		this.speculating++;
		try {
			return attempt();
		} catch {
			return undefined;
		} finally {
			this.speculating--;
		}
	}

	/** `eatCloseAngle` rewrites the token list, so it is restored too. */
	private rewindTo(checkpoint: Checkpoint): void {
		this.pos = checkpoint.pos;
		this.tokens = checkpoint.tokens;
		this.errors.length = checkpoint.errorCount;
	}
}

const OPEN_BRACKETS: ReadonlySet<T> = new Set([T.LBrace, T.LParen, T.LBracket]);
const CLOSE_BRACKETS: ReadonlySet<T> = new Set([T.RBrace, T.RParen, T.RBracket]);

interface Checkpoint {
	readonly pos: number;
	readonly errorCount: number;
	readonly tokens: readonly Token[];
}
