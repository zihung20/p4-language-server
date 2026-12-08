import type { Annotation, Name, NodeBase } from './base.js';
import type { TypeNode } from './types.js';
import type { Expr } from './expressions.js';
import type { ConstDecl, ErrorNode, VarDecl } from './declarations.js';

export type Stmt =
	| BlockStmt
	| EmptyStmt
	| AssignStmt
	| CallStmt
	| IfStmt
	| SwitchStmt
	| ReturnStmt
	| ExitStmt
	| ForStmt
	| ForInStmt
	| BreakStmt
	| ContinueStmt
	| VarDecl
	| ConstDecl
	| ErrorNode;

export interface BlockStmt extends NodeBase {
	readonly kind: 'BlockStmt';
	readonly annotations: readonly Annotation[];
	readonly statements: readonly Stmt[];
}

export interface EmptyStmt extends NodeBase {
	readonly kind: 'EmptyStmt';
}

export interface AssignStmt extends NodeBase {
	readonly kind: 'AssignStmt';
	readonly target: Expr;
	readonly value: Expr;
}

interface CallStmt extends NodeBase {
	readonly kind: 'CallStmt';
	readonly call: Expr;
}

export interface IfStmt extends NodeBase {
	readonly kind: 'IfStmt';
	readonly condition: Expr;
	readonly then: Stmt;
	readonly otherwise?: Stmt;
}

export interface SwitchStmt extends NodeBase {
	readonly kind: 'SwitchStmt';
	readonly subject: Expr;
	readonly cases: readonly SwitchCase[];
}

export interface SwitchCase extends NodeBase {
	readonly kind: 'SwitchCase';
	/** `undefined` for the `default` label. */
	readonly label?: Expr;
	/** Absent for a fall-through label. */
	readonly body?: BlockStmt;
}

interface ReturnStmt extends NodeBase {
	readonly kind: 'ReturnStmt';
	readonly value?: Expr;
}

interface ExitStmt extends NodeBase {
	readonly kind: 'ExitStmt';
}

/** `for (init; condition; update) body`, P4-16 v1.2.5. */
export interface ForStmt extends NodeBase {
	readonly kind: 'ForStmt';
	readonly annotations: readonly Annotation[];
	readonly init: readonly Stmt[];
	readonly condition?: Expr;
	readonly update: readonly Stmt[];
	readonly body: Stmt;
}

/** `for (T x in collection)` or `for (T x in lo .. hi)`. */
export interface ForInStmt extends NodeBase {
	readonly kind: 'ForInStmt';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly name: Name;
	readonly collection: Expr;
	readonly rangeEnd?: Expr;
	readonly body: Stmt;
}

interface BreakStmt extends NodeBase {
	readonly kind: 'BreakStmt';
}

interface ContinueStmt extends NodeBase {
	readonly kind: 'ContinueStmt';
}
