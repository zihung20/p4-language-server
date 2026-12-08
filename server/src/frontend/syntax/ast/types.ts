import type { Name, NodeBase } from './base.js';
import type { Expr } from './expressions.js';
import type { ErrorNode } from './declarations.js';

export type TypeNode =
	| BaseTypeNode
	| TypeNameNode
	| SpecializedTypeNode
	| HeaderStackTypeNode
	| TupleTypeNode
	| ListTypeNode
	| DontCareTypeNode
	| ErrorNode;

export type BaseTypeName = 'bit' | 'int' | 'varbit' | 'bool' | 'error' | 'match_kind' | 'string' | 'void';

export interface BaseTypeNode extends NodeBase {
	readonly kind: 'BaseType';
	readonly name: BaseTypeName;
	/** The `N` in `bit<N>`; absent for the unsized `bit` / `int` forms. */
	readonly size?: Expr;
}

interface TypeNameNode extends NodeBase {
	readonly kind: 'TypeName';
	readonly name: Name;
}

export interface SpecializedTypeNode extends NodeBase {
	readonly kind: 'SpecializedType';
	readonly base: TypeNode;
	readonly args: readonly TypeNode[];
}

interface HeaderStackTypeNode extends NodeBase {
	readonly kind: 'HeaderStackType';
	readonly element: TypeNode;
	readonly size: Expr;
}

interface TupleTypeNode extends NodeBase {
	readonly kind: 'TupleType';
	readonly args: readonly TypeNode[];
}

interface ListTypeNode extends NodeBase {
	readonly kind: 'ListType';
	readonly element: TypeNode;
}

interface DontCareTypeNode extends NodeBase {
	readonly kind: 'DontCareType';
}
