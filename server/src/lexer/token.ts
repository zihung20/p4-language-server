/**
 * Token kinds for P4_16.
 *
 * The 42 reserved keywords are taken verbatim from Appendix B of the
 * P4_16 specification (`sec-p4-keywords`). Everything else that reads like a
 * keyword in P4 -- `key`, `actions`, `size`, `default_action`, `exact`, `lpm`,
 * `accept`, `reject`, ... -- is *contextual*: the spec permits them as ordinary
 * identifiers, so they are lexed as `Identifier` and recognised by the parser
 * from position alone.
 */
export enum T {
	EOF,
	Unknown,

	Identifier,
	Integer,
	String,

	// --- reserved keywords (spec appendix B) ---
	Abstract,
	Action,
	Apply,
	Bit,
	Bool,
	Break,
	Const,
	Continue,
	Control,
	Default,
	Else,
	Enum,
	Error,
	Exit,
	Extern,
	False,
	For,
	Header,
	HeaderUnion,
	If,
	In,
	Inout,
	Int,
	List,
	MatchKind,
	Out,
	Package,
	Parser,
	Return,
	Select,
	State,
	StringType,
	Struct,
	Switch,
	Table,
	This,
	Transition,
	True,
	Tuple,
	Type,
	Typedef,
	ValueSet,
	Varbit,
	Void,

	// --- punctuation ---
	LParen,
	RParen,
	LBrace,
	RBrace,
	LBracket,
	RBracket,
	Semicolon,
	Comma,
	Colon,
	Question,
	At,
	Dot,
	DotDot,
	/** `...`, the "and the rest" marker in struct and list expressions. */
	DotDotDot,
	Underscore,
	/** `{#}`, the invalid-header expression. */
	InvalidHeader,

	// --- operators ---
	Assign,
	/** `+=`, `|=`, `|+|=` and the other compound assignments of P4-16 v1.2.5. */
	CompoundAssign,
	/** `+:` in an indexed slice `x[base +: width]`. */
	PlusColon,
	Plus,
	Minus,
	Star,
	Slash,
	Percent,
	PlusSat, // |+|
	MinusSat, // |-|
	PlusPlus, // ++ (concatenation)
	Lt,
	Gt,
	Le,
	Ge,
	Eq,
	Ne,
	Shl, // <<
	Shr, // >>
	Amp,
	Pipe,
	Caret,
	Tilde,
	Bang,
	AndAnd,
	OrOr,
	Mask, // &&&

	// --- preprocessor ---
	/** A whole `#...` directive line, including its continuations. */
	Directive
}

/** Human-readable token text, for diagnostics such as "expected ';'". */
export const TOKEN_NAMES: Readonly<Record<T, string>> = {
	[T.EOF]: 'end of file',
	[T.Unknown]: 'unexpected character',
	[T.Identifier]: 'identifier',
	[T.Integer]: 'integer literal',
	[T.String]: 'string literal',

	[T.Abstract]: 'abstract',
	[T.Action]: 'action',
	[T.Apply]: 'apply',
	[T.Bit]: 'bit',
	[T.Bool]: 'bool',
	[T.Const]: 'const',
	[T.Control]: 'control',
	[T.Default]: 'default',
	[T.Else]: 'else',
	[T.Enum]: 'enum',
	[T.Error]: 'error',
	[T.Exit]: 'exit',
	[T.Extern]: 'extern',
	[T.False]: 'false',
	[T.For]: 'for',
	[T.Break]: 'break',
	[T.Continue]: 'continue',
	[T.CompoundAssign]: 'op=',
	[T.PlusColon]: '+:',
	[T.Header]: 'header',
	[T.HeaderUnion]: 'header_union',
	[T.If]: 'if',
	[T.In]: 'in',
	[T.Inout]: 'inout',
	[T.Int]: 'int',
	[T.List]: 'list',
	[T.MatchKind]: 'match_kind',
	[T.Out]: 'out',
	[T.Package]: 'package',
	[T.Parser]: 'parser',
	[T.Return]: 'return',
	[T.Select]: 'select',
	[T.State]: 'state',
	[T.StringType]: 'string',
	[T.Struct]: 'struct',
	[T.Switch]: 'switch',
	[T.Table]: 'table',
	[T.This]: 'this',
	[T.Transition]: 'transition',
	[T.True]: 'true',
	[T.Tuple]: 'tuple',
	[T.Type]: 'type',
	[T.Typedef]: 'typedef',
	[T.ValueSet]: 'value_set',
	[T.Varbit]: 'varbit',
	[T.Void]: 'void',

	[T.LParen]: '(',
	[T.RParen]: ')',
	[T.LBrace]: '{',
	[T.RBrace]: '}',
	[T.LBracket]: '[',
	[T.RBracket]: ']',
	[T.Semicolon]: ';',
	[T.Comma]: ',',
	[T.Colon]: ':',
	[T.Question]: '?',
	[T.At]: '@',
	[T.Dot]: '.',
	[T.DotDot]: '..',
	[T.DotDotDot]: '...',
	[T.Underscore]: '_',
	[T.InvalidHeader]: '{#}',

	[T.Assign]: '=',
	[T.Plus]: '+',
	[T.Minus]: '-',
	[T.Star]: '*',
	[T.Slash]: '/',
	[T.Percent]: '%',
	[T.PlusSat]: '|+|',
	[T.MinusSat]: '|-|',
	[T.PlusPlus]: '++',
	[T.Lt]: '<',
	[T.Gt]: '>',
	[T.Le]: '<=',
	[T.Ge]: '>=',
	[T.Eq]: '==',
	[T.Ne]: '!=',
	[T.Shl]: '<<',
	[T.Shr]: '>>',
	[T.Amp]: '&',
	[T.Pipe]: '|',
	[T.Caret]: '^',
	[T.Tilde]: '~',
	[T.Bang]: '!',
	[T.AndAnd]: '&&',
	[T.OrOr]: '||',
	[T.Mask]: '&&&',

	[T.Directive]: 'preprocessor directive'
};

export const KEYWORDS: ReadonlyMap<string, T> = new Map([
	['abstract', T.Abstract],
	['action', T.Action],
	['apply', T.Apply],
	['bit', T.Bit],
	['bool', T.Bool],
	['const', T.Const],
	['control', T.Control],
	['default', T.Default],
	['else', T.Else],
	['enum', T.Enum],
	['error', T.Error],
	['exit', T.Exit],
	['extern', T.Extern],
	['false', T.False],
	['for', T.For],
	['break', T.Break],
	['continue', T.Continue],
	['header', T.Header],
	['header_union', T.HeaderUnion],
	['if', T.If],
	['in', T.In],
	['inout', T.Inout],
	['int', T.Int],
	['list', T.List],
	['match_kind', T.MatchKind],
	['out', T.Out],
	['package', T.Package],
	['parser', T.Parser],
	['return', T.Return],
	['select', T.Select],
	['state', T.State],
	['string', T.StringType],
	['struct', T.Struct],
	['switch', T.Switch],
	['table', T.Table],
	['this', T.This],
	['transition', T.Transition],
	['true', T.True],
	['tuple', T.Tuple],
	['type', T.Type],
	['typedef', T.Typedef],
	['value_set', T.ValueSet],
	['varbit', T.Varbit],
	// `verify` is listed in Appendix B but appears nowhere in the grammar, and
	// core.p4 declares it as an ordinary `extern void verify(...)`. Lexing it as a
	// keyword would make the standard library itself unparseable.
	['void', T.Void]
]);

const KEYWORD_KINDS: ReadonlySet<T> = new Set(KEYWORDS.values());

export function isKeyword(kind: T): boolean {
	return KEYWORD_KINDS.has(kind);
}

/** A half-open source range, in UTF-16 code-unit offsets. */
export interface Span {
	readonly start: number;
	readonly end: number;
}

export interface Trivia {
	readonly kind: 'whitespace' | 'line-comment' | 'block-comment' | 'doc-comment';
	readonly span: Span;
	readonly text: string;
}

export interface Token {
	readonly kind: T;
	/**
	 * Location in the *original* source file.
	 *
	 * For a token produced by macro expansion this is the span of the macro
	 * invocation, not of the macro body -- every downstream consumer (hover,
	 * go-to-definition, diagnostics) can therefore treat spans uniformly, and
	 * only the features that care about macros need to look at `expandedFrom`.
	 */
	readonly span: Span;
	/** Source text of the token, exactly as written. */
	readonly text: string;
	/** Comments and whitespace immediately preceding this token. */
	readonly leading: readonly Trivia[];
	/** True when a line terminator appears in this token's leading trivia. */
	readonly startsLine: boolean;
	/** Decoded value, for `Integer` and `String` tokens. */
	readonly value?: IntegerValue | string;
	/** Set when this token came from expanding a macro. */
	readonly expandedFrom?: MacroExpansion;
}

interface MacroExpansion {
	/** Name of the macro that produced this token. */
	readonly macro: string;
	/** Where the macro was `#define`d, so hover and go-to-definition can reach it. */
	readonly definedAt: Span;
	/** Nesting depth, for macros that expand to other macros. */
	readonly depth: number;
}

export interface IntegerValue {
	/** Declared width in bits, or `undefined` for an unsized `infint` literal. */
	readonly width?: number;
	/** True for the `s` (signed) form, as in `16s-10`. */
	readonly signed: boolean;
	readonly value: bigint;
}

/**
 * Tokens that may begin a declaration. The parser uses this as its recovery
 * synchronisation set: when a construct fails to parse, it skips forward to one
 * of these rather than giving up on the rest of the file.
 */
export const DECLARATION_START: ReadonlySet<T> = new Set([
	T.Abstract,
	T.Action,
	T.Const,
	T.Control,
	T.Enum,
	T.Error,
	T.Extern,
	T.Header,
	T.HeaderUnion,
	T.MatchKind,
	T.Package,
	T.Parser,
	T.State,
	T.Struct,
	T.Table,
	T.Type,
	T.Typedef,
	T.ValueSet
]);
