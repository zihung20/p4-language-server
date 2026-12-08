import { integerOf, T, type Span, type Token } from '../lexer/token.js';
import { lexDirectiveText } from './directives.js';
import type { MacroDef, ReportProblem } from './types.js';

/** Operator precedence for `#if` conditions, loosest first. */
const PRECEDENCE: ReadonlyArray<readonly T[]> = [
	[T.OrOr],
	[T.AndAnd],
	[T.Pipe],
	[T.Caret],
	[T.Amp],
	[T.Eq, T.Ne],
	[T.Lt, T.Gt, T.Le, T.Ge],
	[T.Shl, T.Shr],
	[T.Plus, T.Minus],
	[T.Star, T.Slash, T.Percent]
];

/**
 * Evaluates a `#if` / `#elif` condition: `defined(X)`, integer literals, the C
 * operators and object-like macros. An unknown identifier is 0, as in C.
 */
export function evaluateCondition(
	args: string,
	argOffset: number,
	macros: ReadonlyMap<string, MacroDef>,
	report: ReportProblem
): boolean {
	const tokens = lexDirectiveText(args, argOffset, report);
	const evaluator = new ConditionEvaluator(tokens, macros);
	try {
		const value = evaluator.ternary();
		const trailing = evaluator.peek();
		if (trailing) {
			const span: Span = { start: argOffset + trailing.span.start, end: argOffset + trailing.span.end };
			report({ span, message: 'Trailing tokens in preprocessor condition.', severity: 'warning' });
		}
		return value !== 0n;
	} catch {
		const span: Span = { start: argOffset, end: argOffset + args.length };
		report({ span, message: 'Could not evaluate preprocessor condition; assuming false.', severity: 'warning' });
		return false;
	}
}

class ConditionEvaluator {
	private pos = 0;

	constructor(
		private readonly tokens: readonly Token[],
		private readonly macros: ReadonlyMap<string, MacroDef>
	) {}

	peek(): Token | undefined {
		return this.tokens[this.pos];
	}

	ternary(): bigint {
		const condition = this.binary(0);
		if (!this.eat(T.Question)) {
			return condition;
		}
		const whenTrue = this.ternary();
		if (!this.eat(T.Colon)) {
			throw new Error('expected :');
		}
		const whenFalse = this.ternary();
		return condition === 0n ? whenFalse : whenTrue;
	}

	private eat(kind: T): boolean {
		if (this.tokens[this.pos]?.kind !== kind) {
			return false;
		}
		this.pos++;
		return true;
	}

	private binary(level: number): bigint {
		if (level >= PRECEDENCE.length) {
			return this.unary();
		}
		let left = this.binary(level + 1);
		for (;;) {
			const kind = this.peek()?.kind;
			if (kind === undefined || !PRECEDENCE[level]!.includes(kind)) {
				return left;
			}
			this.pos++;
			left = applyOperator(kind, left, this.binary(level + 1));
		}
	}

	private unary(): bigint {
		if (this.eat(T.Bang)) {
			return this.unary() === 0n ? 1n : 0n;
		}
		if (this.eat(T.Minus)) {
			return -this.unary();
		}
		if (this.eat(T.Plus)) {
			return this.unary();
		}
		if (this.eat(T.Tilde)) {
			return ~this.unary();
		}
		return this.primary();
	}

	private primary(): bigint {
		const token = this.peek();
		if (!token) {
			throw new Error('unexpected end of condition');
		}
		if (this.eat(T.LParen)) {
			const value = this.ternary();
			if (!this.eat(T.RParen)) {
				throw new Error('expected )');
			}
			return value;
		}
		this.pos++;
		if (token.kind === T.Integer) {
			return integerOf(token).value;
		}
		if (token.kind === T.True) {
			return 1n;
		}
		if (token.kind === T.False) {
			return 0n;
		}
		if (token.kind === T.Identifier) {
			return token.text === 'defined' ? this.defined() : this.macroValue(token.text);
		}
		throw new Error(`unexpected token ${token.text}`);
	}

	private defined(): bigint {
		const parenthesised = this.eat(T.LParen);
		const target = this.peek();
		if (target?.kind !== T.Identifier) {
			throw new Error('expected macro name');
		}
		this.pos++;
		if (parenthesised && !this.eat(T.RParen)) {
			throw new Error('expected )');
		}
		return this.macros.has(target.text) ? 1n : 0n;
	}

	private macroValue(name: string): bigint {
		const body = this.macros.get(name)?.body;
		if (body?.length === 1 && body[0]!.kind === T.Integer) {
			return integerOf(body[0]!).value;
		}
		return 0n;
	}
}

function applyOperator(kind: T, left: bigint, right: bigint): bigint {
	// Comparisons and `&&`/`||` give 0 or 1, as in C. Both sides are always evaluated.
	const bool = (value: boolean): bigint => (value ? 1n : 0n);
	switch (kind) {
		case T.OrOr:
			return bool(left !== 0n || right !== 0n);
		case T.AndAnd:
			return bool(left !== 0n && right !== 0n);
		case T.Pipe:
			return left | right;
		case T.Caret:
			return left ^ right;
		case T.Amp:
			return left & right;
		case T.Eq:
			return bool(left === right);
		case T.Ne:
			return bool(left !== right);
		case T.Lt:
			return bool(left < right);
		case T.Gt:
			return bool(left > right);
		case T.Le:
			return bool(left <= right);
		case T.Ge:
			return bool(left >= right);
		case T.Shl:
			return left << right;
		case T.Shr:
			return left >> right;
		case T.Plus:
			return left + right;
		case T.Minus:
			return left - right;
		case T.Star:
			return left * right;
		case T.Slash:
		case T.Percent:
			if (right === 0n) {
				throw new Error('division by zero');
			}
			return kind === T.Slash ? left / right : left % right;
		default:
			throw new Error('unexpected operator');
	}
}
