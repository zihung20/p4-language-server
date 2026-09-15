import type { IntegerValue, Span, Token } from '../lexer/token.js';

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

// ----------------------------------------------------------------------- types

export type TypeNode =
	| BaseTypeNode
	| TypeNameNode
	| SpecializedTypeNode
	| HeaderStackTypeNode
	| TupleTypeNode
	| ListTypeNode
	| DontCareTypeNode
	| ErrorNode;

export type BaseTypeName =
	| 'bit'
	| 'int'
	| 'varbit'
	| 'bool'
	| 'error'
	| 'match_kind'
	| 'string'
	| 'void';

export interface BaseTypeNode extends NodeBase {
	readonly kind: 'BaseType';
	readonly name: BaseTypeName;
	/** The `N` in `bit<N>`; absent for the unsized `bit` / `int` forms. */
	readonly size?: Expr;
}

export interface TypeNameNode extends NodeBase {
	readonly kind: 'TypeName';
	readonly name: Name;
}

export interface SpecializedTypeNode extends NodeBase {
	readonly kind: 'SpecializedType';
	readonly base: TypeNode;
	readonly args: readonly TypeNode[];
}

export interface HeaderStackTypeNode extends NodeBase {
	readonly kind: 'HeaderStackType';
	readonly element: TypeNode;
	readonly size: Expr;
}

export interface TupleTypeNode extends NodeBase {
	readonly kind: 'TupleType';
	readonly args: readonly TypeNode[];
}

export interface ListTypeNode extends NodeBase {
	readonly kind: 'ListType';
	readonly element: TypeNode;
}

export interface DontCareTypeNode extends NodeBase {
	readonly kind: 'DontCareType';
}

// ----------------------------------------------------------------- expressions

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

export interface StringLiteral extends NodeBase {
	readonly kind: 'StringLiteral';
	readonly value: string;
}

export interface BoolLiteral extends NodeBase {
	readonly kind: 'BoolLiteral';
	readonly value: boolean;
}

export interface ThisExpr extends NodeBase {
	readonly kind: 'ThisExpr';
}

/** `_` in a keyset or an argument list. */
export interface DontCareExpr extends NodeBase {
	readonly kind: 'DontCareExpr';
}

/** `...` in a struct or list expression. */
export interface DotsExpr extends NodeBase {
	readonly kind: 'DotsExpr';
}

/** `{#}`, the invalid header value. */
export interface InvalidHeaderExpr extends NodeBase {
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

export interface UnaryExpr extends NodeBase {
	readonly kind: 'UnaryExpr';
	readonly operator: '!' | '~' | '-' | '+';
	readonly operand: Expr;
}

export type BinaryOperator =
	| '*' | '/' | '%'
	| '+' | '-' | '|+|' | '|-|'
	| '<<' | '>>'
	| '<' | '>' | '<=' | '>='
	| '==' | '!='
	| '&' | '^' | '|'
	| '++'
	| '&&' | '||';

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
export interface ListExpr extends NodeBase {
	readonly kind: 'ListExpr';
	readonly elements: readonly Expr[];
}

/** `{ field = value, ... }` */
export interface StructExpr extends NodeBase {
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
export interface MaskExpr extends NodeBase {
	readonly kind: 'MaskExpr';
	readonly value: Expr;
	readonly mask: Expr;
}

/** `lo .. hi`, only valid in a keyset. */
export interface RangeExpr extends NodeBase {
	readonly kind: 'RangeExpr';
	readonly lo: Expr;
	readonly hi: Expr;
}

/** The `default` keyword used as a value. */
export interface DefaultExpr extends NodeBase {
	readonly kind: 'DefaultExpr';
}

// ------------------------------------------------------------------ statements

export type Stmt =
	| BlockStmt
	| EmptyStmt
	| AssignStmt
	| CallStmt
	| IfStmt
	| SwitchStmt
	| ReturnStmt
	| ExitStmt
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

export interface CallStmt extends NodeBase {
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

export interface ReturnStmt extends NodeBase {
	readonly kind: 'ReturnStmt';
	readonly value?: Expr;
}

export interface ExitStmt extends NodeBase {
	readonly kind: 'ExitStmt';
}

// ---------------------------------------------------------------- declarations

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
