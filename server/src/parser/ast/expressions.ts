import type { IntegerValue, Span } from '../../lexer/token.js';
import type { Name, NodeBase } from './base.js';
import type { TypeNode } from './types.js';
import type { ErrorNode } from './declarations.js';

export type Expr =
	| IntLiteral
	| StringLiteral
	| BoolLiteral
	| ThisExpr
	| DontCareExpr
	| DotsExpr
	| InvalidHeaderExpr
	| NameExpr
	| MemberExpr
	| IndexExpr
	| SliceExpr
	| CallExpr
	| CastExpr
	| UnaryExpr
	| BinaryExpr
	| TernaryExpr
	| ParenExpr
	| ListExpr
	| StructExpr
	| MaskExpr
	| RangeExpr
	| DefaultExpr
	| ErrorNode;

export interface IntLiteral extends NodeBase {
	readonly kind: 'IntLiteral';
	readonly value: IntegerValue;
	readonly text: string;
}

interface StringLiteral extends NodeBase {
	readonly kind: 'StringLiteral';
	readonly value: string;
}

interface BoolLiteral extends NodeBase {
	readonly kind: 'BoolLiteral';
	readonly value: boolean;
}

interface ThisExpr extends NodeBase {
	readonly kind: 'ThisExpr';
}

/** `_` in a keyset or an argument list. */
interface DontCareExpr extends NodeBase {
	readonly kind: 'DontCareExpr';
}

/** `...` in a struct or list expression. */
interface DotsExpr extends NodeBase {
	readonly kind: 'DotsExpr';
}

/** `{#}`, the invalid header value. */
interface InvalidHeaderExpr extends NodeBase {
	readonly kind: 'InvalidHeaderExpr';
}

export interface NameExpr extends NodeBase {
	readonly kind: 'NameExpr';
	readonly name: Name;
}

export interface MemberExpr extends NodeBase {
	readonly kind: 'MemberExpr';
	readonly object: Expr;
	readonly member: Name;
	/** Span of the `.`, so completion can tell "after the dot" from "on the dot". */
	readonly dotSpan: Span;
}

export interface IndexExpr extends NodeBase {
	readonly kind: 'IndexExpr';
	readonly array: Expr;
	readonly index: Expr;
}

export interface SliceExpr extends NodeBase {
	readonly kind: 'SliceExpr';
	readonly value: Expr;
	readonly hi: Expr;
	readonly lo: Expr;
	/** `x[base +: width]`: `hi` holds the base and `lo` the width. */
	readonly indexed?: boolean;
}

export interface CallExpr extends NodeBase {
	readonly kind: 'CallExpr';
	readonly callee: Expr;
	readonly typeArgs: readonly TypeNode[];
	readonly args: readonly Argument[];
	/** Span from `(` to `)`, used to decide whether the cursor is inside the call. */
	readonly argsSpan: Span;
}

export interface Argument extends NodeBase {
	readonly kind: 'Argument';
	/** Present for the `name = value` form. */
	readonly name?: Name;
	readonly value: Expr;
}

export interface CastExpr extends NodeBase {
	readonly kind: 'CastExpr';
	readonly type: TypeNode;
	readonly operand: Expr;
}

interface UnaryExpr extends NodeBase {
	readonly kind: 'UnaryExpr';
	readonly operator: '!' | '~' | '-' | '+';
	readonly operand: Expr;
}

export type BinaryOperator =
	'*' | '/' | '%' | '+' | '-' | '|+|' | '|-|' | '<<' | '>>' | '<' | '>' | '<=' | '>=' | '==' | '!=' | '&' | '^' | '|' | '++' | '&&' | '||';

export interface BinaryExpr extends NodeBase {
	readonly kind: 'BinaryExpr';
	readonly operator: BinaryOperator;
	readonly operatorSpan: Span;
	readonly left: Expr;
	readonly right: Expr;
}

export interface TernaryExpr extends NodeBase {
	readonly kind: 'TernaryExpr';
	readonly condition: Expr;
	readonly whenTrue: Expr;
	readonly whenFalse: Expr;
}

export interface ParenExpr extends NodeBase {
	readonly kind: 'ParenExpr';
	readonly inner: Expr;
	/**
	 * Set when `(name)` could equally have been a cast.
	 *
	 * The P4 grammar cannot distinguish `(a) - b` from `(a)(-b)` without knowing
	 * whether `a` names a type, which the parser does not yet know. The parser
	 * commits to the reading that is overwhelmingly more common and records the
	 * alternative here, so name resolution can report the discrepancy instead of
	 * silently accepting a wrong parse.
	 */
	readonly castCandidate?: Name;
}

/** `{ a, b, c }` */
interface ListExpr extends NodeBase {
	readonly kind: 'ListExpr';
	readonly elements: readonly Expr[];
}

/** `{ field = value, ... }` */
interface StructExpr extends NodeBase {
	readonly kind: 'StructExpr';
	readonly fields: readonly StructField[];
	/** True when the literal ends with `...`. */
	readonly hasDots: boolean;
}

export interface StructField extends NodeBase {
	readonly kind: 'StructField';
	readonly name: Name;
	readonly value: Expr;
}

/** `value &&& mask`, only valid in a keyset. */
interface MaskExpr extends NodeBase {
	readonly kind: 'MaskExpr';
	readonly value: Expr;
	readonly mask: Expr;
}

/** `lo .. hi`, only valid in a keyset. */
interface RangeExpr extends NodeBase {
	readonly kind: 'RangeExpr';
	readonly lo: Expr;
	readonly hi: Expr;
}

/** The `default` keyword used as a value. */
interface DefaultExpr extends NodeBase {
	readonly kind: 'DefaultExpr';
}
