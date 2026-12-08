import type * as ast from '../../../parser/ast/index.js';
import { exprPath, isMethodCall, isShortCircuit } from '../../../parser/astWalk.js';

/** Where a header sits in the three-state validity lattice at a program point. */
export type Validity = 'valid' | 'invalid' | 'maybe';

export type ValidityMap = ReadonlyMap<string, Validity>;

/**
 * What a condition proves about header validity on each branch, keyed by the
 * path as written. Both are kept: the else of `if (!h.isValid())` is where `h`
 * is known good.
 */
export interface GuardFacts {
	readonly whenTrue: ValidityMap;
	readonly whenFalse: ValidityMap;
}

const NO_FACTS: GuardFacts = { whenTrue: new Map(), whenFalse: new Map() };

/**
 * `&&` proves both operands when true but, when false, only what both agree on;
 * `||` is the mirror image. This lets `a.isValid() && b.isValid()` vouch for
 * both headers inside the branch without silencing a read in its else.
 */
export function guardFacts(condition: ast.Expr): GuardFacts {
	if (condition.kind === 'ParenExpr') {
		return guardFacts(condition.inner);
	}

	if (condition.kind === 'UnaryExpr' && condition.operator === '!') {
		const inner = guardFacts(condition.operand);
		return { whenTrue: inner.whenFalse, whenFalse: inner.whenTrue };
	}

	if (isShortCircuit(condition)) {
		const left = guardFacts(condition.left);
		const right = guardFacts(condition.right);
		return condition.operator === '&&'
			? { whenTrue: union(left.whenTrue, right.whenTrue), whenFalse: agreed(left.whenFalse, right.whenFalse) }
			: { whenTrue: agreed(left.whenTrue, right.whenTrue), whenFalse: union(left.whenFalse, right.whenFalse) };
	}

	if (isMethodCall(condition, 'isValid')) {
		const path = exprPath(condition.callee.object);
		return path ? { whenTrue: new Map([[path, 'valid']]), whenFalse: new Map([[path, 'invalid']]) } : NO_FACTS;
	}

	return NO_FACTS;
}

/** Everything either side proves, for when both sides hold. */
function union(a: ValidityMap, b: ValidityMap): ValidityMap {
	if (a.size === 0) {
		return b;
	}
	if (b.size === 0) {
		return a;
	}
	return new Map([...a, ...b]);
}

/** Only what both sides prove alike, for when either side may be the one holding. */
function agreed(a: ValidityMap, b: ValidityMap): ValidityMap {
	return new Map([...a].filter(([path, validity]) => b.get(path) === validity));
}
