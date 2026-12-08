import type { Span, Token } from '../unit/lexer/token.js';
import type { TypeNode } from './types.js';
import type { Expr } from './expressions.js';

export interface NodeBase {
	readonly kind: string;
	readonly span: Span;
}

/** An identifier occurrence: every name in the tree is one of these. */
export interface Name extends NodeBase {
	readonly kind: 'Name';
	readonly text: string;
	/** True for a `.name` reference to the top-level scope. */
	readonly dotPrefix: boolean;
	/** True when the parser had to synthesise this name to recover from an error. */
	readonly missing: boolean;
}

export interface Annotation extends NodeBase {
	readonly kind: 'Annotation';
	readonly name: Name;
	/** Raw tokens between the delimiters, unparsed. */
	readonly body: readonly Token[];
	/** Parsed arguments, when the body is a plain expression list. */
	readonly args: readonly Expr[];
	/** True for the `@name[...]` structured form. */
	readonly structured: boolean;
}

export type Direction = 'in' | 'out' | 'inout' | 'none';

export interface Parameter extends NodeBase {
	readonly kind: 'Parameter';
	readonly annotations: readonly Annotation[];
	readonly direction: Direction;
	readonly directionSpan?: Span;
	readonly type: TypeNode;
	readonly name: Name;
	readonly defaultValue?: Expr;
	/** True when annotated `@optional`. */
	readonly optional: boolean;
}
