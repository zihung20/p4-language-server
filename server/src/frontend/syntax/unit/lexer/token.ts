/**
 * Token kinds: the reserved keywords of the P4_16 spec, Appendix B. Words like
 * `key` or `exact` are names the parser recognises by position, so they lex as `Identifier`.
 */
export enum T {
	EOF,
	Unknown,

	Identifier,
	Integer,
	String,

	// Reserved keywords (spec appendix B)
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

	// Punctuation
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

	// Operators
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

	// Preprocessor
	/** A whole `#...` directive line, including its continuations. */
	Directive
}

/** The reserved keywords, as written. */
export const KEYWORDS: ReadonlyMap<string, T> = new Map([
	['abstract', T.Abstract],
	['action', T.Action],
	['apply', T.Apply],
	['bit', T.Bit],
	['bool', T.Bool],
	['break', T.Break],
	['const', T.Const],
	['continue', T.Continue],
	['control', T.Control],
	['default', T.Default],
	['else', T.Else],
	['enum', T.Enum],
	['error', T.Error],
	['exit', T.Exit],
	['extern', T.Extern],
	['false', T.False],
	['for', T.For],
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

/** Punctuation and operators, as written. Compound assignments are matched apart, by pattern. */
export const PUNCTUATION: ReadonlyMap<string, T> = new Map([
	['(', T.LParen],
	[')', T.RParen],
	['{', T.LBrace],
	['}', T.RBrace],
	['[', T.LBracket],
	[']', T.RBracket],
	[';', T.Semicolon],
	[',', T.Comma],
	[':', T.Colon],
	['?', T.Question],
	['@', T.At],
	['.', T.Dot],
	['..', T.DotDot],
	['...', T.DotDotDot],
	['{#}', T.InvalidHeader],
	['=', T.Assign],
	['+:', T.PlusColon],
	['+', T.Plus],
	['-', T.Minus],
	['*', T.Star],
	['/', T.Slash],
	['%', T.Percent],
	['|+|', T.PlusSat],
	['|-|', T.MinusSat],
	['++', T.PlusPlus],
	['<', T.Lt],
	['>', T.Gt],
	['<=', T.Le],
	['>=', T.Ge],
	['==', T.Eq],
	['!=', T.Ne],
	['<<', T.Shl],
	['>>', T.Shr],
	['&', T.Amp],
	['|', T.Pipe],
	['^', T.Caret],
	['~', T.Tilde],
	['!', T.Bang],
	['&&', T.AndAnd],
	['||', T.OrOr],
	['&&&', T.Mask]
]);

const UNSPELLED_NAMES: ReadonlyArray<readonly [T, string]> = [
	[T.EOF, 'end of file'],
	[T.Unknown, 'unexpected character'],
	[T.Identifier, 'identifier'],
	[T.Integer, 'integer literal'],
	[T.String, 'string literal'],
	[T.Underscore, '_'],
	[T.CompoundAssign, 'op='],
	[T.Directive, 'preprocessor directive']
];

/** Human-readable token text, for messages such as "expected ';'". */
export const TOKEN_NAMES: ReadonlyMap<T, string> = new Map([
	...[...KEYWORDS, ...PUNCTUATION].map(([spelling, kind]): [T, string] => [kind, spelling]),
	...UNSPELLED_NAMES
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
	/** In the source file; a token from a macro expansion has the span of the macro's use (see `expandedFrom`). */
	readonly span: Span;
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

export interface MacroExpansion {
	readonly macro: string;
	/** Where the macro was `#define`d, so hover and go-to-definition can reach it. */
	readonly definedAt: Span;
	/** Nesting depth, for macros that expand to other macros. */
	readonly depth: number;
}

/** An unsized zero, for an `Integer` token the lexer could not decode. */
const NO_INTEGER: IntegerValue = { signed: false, value: 0n };

export function integerOf(token: Token): IntegerValue {
	return typeof token.value === 'object' ? token.value : NO_INTEGER;
}

export function stringOf(token: Token): string {
	return typeof token.value === 'string' ? token.value : token.text;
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
