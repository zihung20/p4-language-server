import type { Span, Token } from '../../lexer/token.js';
import type { Annotation, Name, NodeBase, Parameter } from './base.js';
import type { TypeNode } from './types.js';
import type { Argument, Expr, StructField } from './expressions.js';
import type { BlockStmt, EmptyStmt, Stmt, SwitchCase } from './statements.js';

export type Decl =
	| ConstDecl
	| VarDecl
	| InstantiationDecl
	| StructLikeDecl
	| EnumDecl
	| TypedefDecl
	| ErrorDecl
	| MatchKindDecl
	| ExternObjectDecl
	| FunctionDecl
	| ParserDecl
	| ParserTypeDecl
	| ControlDecl
	| ControlTypeDecl
	| PackageDecl
	| ActionDecl
	| TableDecl
	| ValueSetDecl
	| EmptyStmt
	| ErrorNode;

export interface ConstDecl extends NodeBase {
	readonly kind: 'ConstDecl';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly name: Name;
	readonly value?: Expr;
}

export interface VarDecl extends NodeBase {
	readonly kind: 'VarDecl';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly name: Name;
	readonly init?: Expr;
}

export interface InstantiationDecl extends NodeBase {
	readonly kind: 'InstantiationDecl';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly args: readonly Argument[];
	readonly name: Name;
	/** The `= { ... }` body used to supply abstract method implementations. */
	readonly body?: readonly Decl[];
}

export interface StructLikeDecl extends NodeBase {
	readonly kind: 'StructLikeDecl';
	readonly keyword: 'header' | 'header_union' | 'struct';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly fields: readonly FieldDecl[];
}

export interface FieldDecl extends NodeBase {
	readonly kind: 'FieldDecl';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly name: Name;
}

export interface EnumDecl extends NodeBase {
	readonly kind: 'EnumDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	/** Present for a serializable enum, as in `enum bit<16> EtherType`. */
	readonly underlying?: TypeNode;
	readonly members: readonly EnumMember[];
}

export interface EnumMember extends NodeBase {
	readonly kind: 'EnumMember';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly value?: Expr;
}

export interface TypedefDecl extends NodeBase {
	readonly kind: 'TypedefDecl';
	/** `typedef` creates an alias; `type` creates a distinct new type. */
	readonly keyword: 'typedef' | 'type';
	readonly annotations: readonly Annotation[];
	readonly type: TypeNode;
	readonly name: Name;
}

export interface ErrorDecl extends NodeBase {
	readonly kind: 'ErrorDecl';
	readonly members: readonly EnumMember[];
}

export interface MatchKindDecl extends NodeBase {
	readonly kind: 'MatchKindDecl';
	readonly members: readonly EnumMember[];
}

export interface ExternObjectDecl extends NodeBase {
	readonly kind: 'ExternObjectDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly methods: readonly FunctionDecl[];
}

export interface FunctionDecl extends NodeBase {
	readonly kind: 'FunctionDecl';
	readonly annotations: readonly Annotation[];
	/** True for a prototype inside an `extern` block or a top-level `extern` function. */
	readonly isExtern: boolean;
	/** True for a constructor prototype, which has no return type. */
	readonly isConstructor: boolean;
	readonly abstract: boolean;
	readonly returnType?: TypeNode;
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
	readonly body?: BlockStmt;
}

export interface ParserTypeDecl extends NodeBase {
	readonly kind: 'ParserTypeDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
}

export interface ParserDecl extends NodeBase {
	readonly kind: 'ParserDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
	readonly constructorParams: readonly Parameter[];
	readonly locals: readonly Decl[];
	readonly states: readonly ParserState[];
	/** Span of the `{ ... }` body, used to tell "inside this parser" from outside. */
	readonly bodySpan: Span;
}

export interface ParserState extends NodeBase {
	readonly kind: 'ParserState';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly statements: readonly Stmt[];
	readonly transition?: TransitionStmt;
	readonly bodySpan: Span;
}

export interface TransitionStmt extends NodeBase {
	readonly kind: 'TransitionStmt';
	/** A plain `transition next_state;`. */
	readonly target?: Name;
	/** A `transition select(...) { ... }`. */
	readonly select?: SelectExpr;
	/** Span of the `transition` keyword, for completion positioning. */
	readonly keywordSpan: Span;
}

export interface SelectExpr extends NodeBase {
	readonly kind: 'SelectExpr';
	readonly keys: readonly Expr[];
	readonly cases: readonly SelectCase[];
	/** Span of the `( ... )` key list. */
	readonly keysSpan: Span;
	/** Span of the `{ ... }` case list. */
	readonly casesSpan: Span;
}

export interface SelectCase extends NodeBase {
	readonly kind: 'SelectCase';
	readonly keyset: readonly Expr[];
	/** The target state. Missing when the user has not typed it yet. */
	readonly target: Name;
	/** True for the `default` or `_` label. */
	readonly isDefault: boolean;
}

export interface ControlTypeDecl extends NodeBase {
	readonly kind: 'ControlTypeDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
}

export interface ControlDecl extends NodeBase {
	readonly kind: 'ControlDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
	readonly constructorParams: readonly Parameter[];
	readonly locals: readonly Decl[];
	readonly body?: BlockStmt;
	readonly bodySpan: Span;
}

export interface PackageDecl extends NodeBase {
	readonly kind: 'PackageDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly typeParams: readonly Name[];
	readonly params: readonly Parameter[];
}

export interface ActionDecl extends NodeBase {
	readonly kind: 'ActionDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly params: readonly Parameter[];
	readonly body?: BlockStmt;
}

export interface TableDecl extends NodeBase {
	readonly kind: 'TableDecl';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly properties: readonly TableProperty[];
	readonly bodySpan: Span;
}

export type TableProperty = KeyProperty | ActionsProperty | EntriesProperty | GenericProperty;

export interface KeyProperty extends NodeBase {
	readonly kind: 'KeyProperty';
	readonly elements: readonly KeyElement[];
	readonly bodySpan: Span;
}

export interface KeyElement extends NodeBase {
	readonly kind: 'KeyElement';
	readonly expr: Expr;
	readonly matchKind: Name;
	readonly annotations: readonly Annotation[];
}

export interface ActionsProperty extends NodeBase {
	readonly kind: 'ActionsProperty';
	readonly actions: readonly ActionRef[];
	readonly bodySpan: Span;
}

export interface ActionRef extends NodeBase {
	readonly kind: 'ActionRef';
	readonly annotations: readonly Annotation[];
	readonly name: Name;
	readonly args: readonly Argument[];
}

export interface EntriesProperty extends NodeBase {
	readonly kind: 'EntriesProperty';
	readonly isConst: boolean;
	readonly entries: readonly TableEntry[];
	readonly bodySpan: Span;
}

export interface TableEntry extends NodeBase {
	readonly kind: 'TableEntry';
	readonly keyset: readonly Expr[];
	readonly action: ActionRef;
	readonly priority?: Expr;
}

/** `size = 1024;`, `default_action = drop();`, and any target-specific property. */
export interface GenericProperty extends NodeBase {
	readonly kind: 'GenericProperty';
	readonly annotations: readonly Annotation[];
	readonly isConst: boolean;
	readonly name: Name;
	readonly value: Expr;
}

export interface ValueSetDecl extends NodeBase {
	readonly kind: 'ValueSetDecl';
	readonly annotations: readonly Annotation[];
	readonly elementType: TypeNode;
	readonly size: Expr;
	readonly name: Name;
}

export interface ErrorNode extends NodeBase {
	readonly kind: 'ErrorNode';
	/** Tokens that were skipped while recovering. */
	readonly skipped: readonly Token[];
}

export interface Program extends NodeBase {
	readonly kind: 'Program';
	readonly declarations: readonly Decl[];
}

export type AnyNode =
	| Program
	| Decl
	| Stmt
	| Expr
	| TypeNode
	| Name
	| Annotation
	| Parameter
	| ParserState
	| TransitionStmt
	| SelectExpr
	| SelectCase
	| SwitchCase
	| FieldDecl
	| EnumMember
	| StructField
	| Argument
	| TableProperty
	| KeyElement
	| ActionRef
	| TableEntry;
