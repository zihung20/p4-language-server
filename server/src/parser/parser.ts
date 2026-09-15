import { DECLARATION_START, T, TOKEN_NAMES, type Span, type Token } from '../lexer/token.js';
import type * as ast from './ast.js';

export interface ParseError {
	readonly span: Span;
	readonly message: string;
}

export interface ParseResult {
	readonly program: ast.Program;
	readonly errors: readonly ParseError[];
}

/**
 * Tokens that may appear where the grammar writes `name`.
 *
 * `apply`, `state`, `type` and `list` are reserved words that the grammar
 * nevertheless permits as ordinary names (`nonTypeName` in Appendix G), which is
 * why they cannot simply be rejected here.
 */
const NAME_TOKENS: ReadonlySet<T> = new Set([
	T.Identifier,
	T.Apply,
	T.State,
	T.Type,
	T.List
]);

const ASSIGN_OPERATORS: ReadonlySet<T> = new Set([T.Assign]);

/** Binary operator precedence, loosest first. Mirrors Section 8 of the spec. */
const BINARY_PRECEDENCE: ReadonlyArray<readonly T[]> = [
	[T.OrOr],
	[T.AndAnd],
	[T.Pipe],
	[T.Caret],
	[T.Amp],
	[T.Eq, T.Ne],
	[T.Lt, T.Gt, T.Le, T.Ge],
	[T.Shl, T.Shr],
	[T.PlusPlus],
	[T.Plus, T.Minus, T.PlusSat, T.MinusSat],
	[T.Star, T.Slash, T.Percent]
];

const BINARY_OPERATOR_TEXT: Partial<Record<T, ast.BinaryOperator>> = {
	[T.OrOr]: '||',
	[T.AndAnd]: '&&',
	[T.Pipe]: '|',
	[T.Caret]: '^',
	[T.Amp]: '&',
	[T.Eq]: '==',
	[T.Ne]: '!=',
	[T.Lt]: '<',
	[T.Gt]: '>',
	[T.Le]: '<=',
	[T.Ge]: '>=',
	[T.Shl]: '<<',
	[T.Shr]: '>>',
	[T.PlusPlus]: '++',
	[T.Plus]: '+',
	[T.Minus]: '-',
	[T.PlusSat]: '|+|',
	[T.MinusSat]: '|-|',
	[T.Star]: '*',
	[T.Slash]: '/',
	[T.Percent]: '%'
};

/**
 * Recovery synchronisation sets. Module scope, not function scope: the mutually
 * recursive parse helpers run before a `const` declared beside them would leave
 * its temporal dead zone.
 */
const STOP_AT_SEMI: ReadonlySet<T> = new Set([T.Semicolon, T.RBrace]);
const STOP_AT_BRACE: ReadonlySet<T> = new Set([T.RBrace]);

/** Tokens that can begin an expression, used by the cast/paren heuristic. */
const EXPRESSION_START: ReadonlySet<T> = new Set([
	T.Identifier, T.Integer, T.String, T.True, T.False, T.This, T.Error,
	T.LParen, T.LBrace, T.Bang, T.Tilde, T.Minus, T.Plus, T.InvalidHeader,
	T.Underscore, T.Default, T.Dot
]);

/**
 * A hand-written recursive-descent parser for P4_16.
 *
 * Two properties matter more here than raw grammar fidelity:
 *
 *  - **It never throws and never gives up.** An unparseable construct becomes an
 *    `ErrorNode`, and parsing resumes at the next declaration boundary. Half of
 *    an editor's life is spent on programs that do not compile, and every
 *    feature downstream -- completion above all -- depends on still getting a
 *    tree for the parts that do parse.
 *
 *  - **It never consults a symbol table.** The reference implementation resolves
 *    the grammar's type-name ambiguity by feeding the parser's symbol table back
 *    into the lexer. That is untenable in an editor, where the symbol table is
 *    always one keystroke out of date. Instead the ambiguous positions are
 *    parsed speculatively, and the residual ambiguity is recorded on the node
 *    (see `ParenExpr.castCandidate`) for name resolution to settle later.
 */
export function parse(input: readonly Token[]): ParseResult {
	let tokens: readonly Token[] = input;
	let pos = 0;
	const errors: ParseError[] = [];
	/** Suppresses error reporting while speculatively parsing. */
	let speculating = 0;

	const program = parseProgram();
	return { program, errors };

	// ------------------------------------------------------------------- cursor

	function peek(offset = 0): Token {
		return tokens[Math.min(pos + offset, tokens.length - 1)]!;
	}

	function at(kind: T, offset = 0): boolean {
		return peek(offset).kind === kind;
	}

	function atEnd(): boolean {
		return peek().kind === T.EOF;
	}

	function advance(): Token {
		const token = peek();
		if (token.kind !== T.EOF) pos++;
		return token;
	}

	function eat(kind: T): Token | undefined {
		return at(kind) ? advance() : undefined;
	}

	function here(): number {
		return peek().span.start;
	}

	/** End of the most recently consumed token, for closing a node's span. */
	function lastEnd(): number {
		return pos > 0 ? tokens[pos - 1]!.span.end : 0;
	}

	function span(start: number): Span {
		return { start, end: Math.max(start, lastEnd()) };
	}

	function error(message: string, at?: Span): void {
		if (speculating > 0) return;
		const target = at ?? peek().span;
		// One error per position is plenty; a cascade helps nobody.
		const last = errors[errors.length - 1];
		if (last && last.span.start === target.start) return;
		errors.push({ span: target, message });
	}

	function expect(kind: T, context?: string): Token | undefined {
		if (at(kind)) return advance();
		const what = TOKEN_NAMES[kind];
		error(
			context
				? `Expected \`${what}\` ${context}, found \`${describe(peek())}\`.`
				: `Expected \`${what}\`, found \`${describe(peek())}\`.`
		);
		return undefined;
	}

	function describe(token: Token): string {
		return token.kind === T.EOF ? 'end of file' : token.text;
	}

	/**
	 * Runs `attempt` without consuming input or reporting errors unless it
	 * succeeds. This is how the type/expression ambiguity is resolved without a
	 * lexer feedback loop.
	 */
	function speculate<R>(attempt: () => R | undefined): R | undefined {
		const savedPos = pos;
		const savedErrors = errors.length;
		// `eatCloseAngle` rewrites the token array in place, so rolling back the
		// cursor alone would leave a half-split `>>` behind.
		const savedTokens = tokens;
		speculating++;
		try {
			const result = attempt();
			if (result === undefined) {
				pos = savedPos;
				tokens = savedTokens;
				errors.length = savedErrors;
			}
			return result;
		} catch {
			pos = savedPos;
			tokens = savedTokens;
			errors.length = savedErrors;
			return undefined;
		} finally {
			speculating--;
		}
	}

	/**
	 * Like `speculate`, but always rewinds. Use it to ask a yes/no question about
	 * what lies ahead without committing to the answer.
	 */
	function lookahead<R>(attempt: () => R | undefined): R | undefined {
		const savedPos = pos;
		const savedErrors = errors.length;
		const savedTokens = tokens;
		speculating++;
		try {
			return attempt();
		} catch {
			return undefined;
		} finally {
			speculating--;
			pos = savedPos;
			tokens = savedTokens;
			errors.length = savedErrors;
		}
	}

	/**
	 * `>>` is one token, but two nested generics end with two closing angle
	 * brackets. Splitting on demand keeps the lexer context-free.
	 */
	function eatCloseAngle(): boolean {
		if (at(T.Gt)) {
			advance();
			return true;
		}
		if (at(T.Shr)) {
			const shr = peek();
			// Replace the `>>` with a single `>` occupying its second half.
			// Consume the first `>` by replacing the `>>` with its second half, so
			// the next closing bracket still finds a token to match.
			tokens = [
				...tokens.slice(0, pos),
				{
					...shr,
					kind: T.Gt,
					text: '>',
					span: { start: shr.span.start + 1, end: shr.span.end },
					leading: []
				},
				...tokens.slice(pos + 1)
			];
			return true;
		}
		return false;
	}

	// --------------------------------------------------------------- recovery

	function errorNode(start: number, stop: ReadonlySet<T>): ast.ErrorNode {
		const skipped: Token[] = [];
		let depth = 0;
		while (!atEnd()) {
			const kind = peek().kind;
			if (depth === 0 && (stop.has(kind) || DECLARATION_START.has(kind))) break;
			if (kind === T.LBrace || kind === T.LParen || kind === T.LBracket) depth++;
			if (kind === T.RBrace || kind === T.RParen || kind === T.RBracket) {
				if (depth === 0) break;
				depth--;
			}
			skipped.push(advance());
		}
		return { kind: 'ErrorNode', span: span(start), skipped };
	}

	/**
	 * Every statement and declaration except a block ends in a `;`. The error
	 * is anchored where the semicolon belongs -- the end of the last token --
	 * rather than on whatever token follows, which is usually on the next line.
	 */
	function expectSemicolon(what = 'the statement'): void {
		if (eat(T.Semicolon)) return;
		if (speculating > 0) return;
		const end = lastEnd();
		// A statement that already failed to parse has reported its own error at
		// or past this point; a second one for the `;` it never reached helps
		// nobody.
		const last = errors[errors.length - 1];
		if (last && last.span.start >= end) return;
		error(`Expected \`;\` to end ${what}.`, { start: end, end });
	}

	// --------------------------------------------------------------- top level

	function parseProgram(): ast.Program {
		const start = here();
		const declarations: ast.Decl[] = [];
		let guard = tokens.length + 1;

		while (!atEnd() && guard-- > 0) {
			const before = pos;
			const decl = parseDeclaration();
			if (decl) declarations.push(decl);
			// Defensive: a production that consumed nothing would spin forever.
			if (pos === before) advance();
		}

		return { kind: 'Program', span: span(start), declarations };
	}

	function parseDeclaration(): ast.Decl | undefined {
		const start = here();

		if (at(T.Semicolon)) {
			advance();
			return { kind: 'EmptyStmt', span: span(start) };
		}

		const annotations = parseAnnotations();

		switch (peek().kind) {
			case T.Const: return parseConstDecl(start, annotations);
			case T.Extern: return parseExternDecl(start, annotations);
			case T.Action: return parseActionDecl(start, annotations);
			case T.Parser: return parseParserDecl(start, annotations);
			case T.Control: return parseControlDecl(start, annotations);
			case T.Package: return parsePackageDecl(start, annotations);
			case T.Header:
			case T.HeaderUnion:
			case T.Struct: return parseStructLikeDecl(start, annotations);
			case T.Enum: return parseEnumDecl(start, annotations);
			case T.Typedef:
			case T.Type: return parseTypedefDecl(start, annotations);
			case T.Error: return parseErrorDecl(start);
			case T.MatchKind: return parseMatchKindDecl(start);
			case T.Table: return parseTableDecl(start, annotations);
			case T.ValueSet: return parseValueSetDecl(start, annotations);
			default:
				break;
		}

		// What remains is an instantiation, a function, or a variable declaration,
		// all of which begin with a type.
		const decl = parseTypedDeclaration(start, annotations, { allowVariable: true });
		if (decl) return decl;

		error(`Expected a declaration, found \`${describe(peek())}\`.`);
		return errorNode(start, STOP_AT_SEMI);
	}

	/**
	 * Parses the declaration forms that begin with a type: instantiations,
	 * functions, constants and variables. Returns `undefined` when the input does
	 * not start with a plausible type, leaving the cursor untouched.
	 */
	function parseTypedDeclaration(
		start: number,
		annotations: readonly ast.Annotation[],
		options: { allowVariable: boolean }
	): ast.Decl | undefined {
		// `void` and a type followed by a name and `(` is a function.
		const fn = speculate(() => {
			const returnType = at(T.Void)
				? ({ kind: 'BaseType', name: 'void', span: (advance(), span(start)) } as ast.BaseTypeNode)
				: tryParseType();
			if (!returnType) return undefined;
			if (!NAME_TOKENS.has(peek().kind)) return undefined;
			const name = parseName();
			const typeParams = parseOptTypeParameters();
			if (!at(T.LParen)) return undefined;
			return { returnType, name, typeParams };
		});

		if (fn) {
			const params = parseParameterList();
			const body = at(T.LBrace) ? parseBlockStatement([]) : undefined;
			if (!body) expectSemicolon('the declaration');
			return {
				kind: 'FunctionDecl',
				span: span(start),
				annotations,
				isExtern: false,
				isConstructor: false,
				abstract: false,
				returnType: fn.returnType,
				name: fn.name,
				typeParams: fn.typeParams,
				params,
				...(body ? { body } : {})
			};
		}

		const type = speculate(() => tryParseType());
		if (!type) return undefined;

		// `Type(args) name;` is an instantiation.
		if (at(T.LParen)) {
			const args = parseArgumentList();
			const name = parseName();
			let body: ast.Decl[] | undefined;
			if (eat(T.Assign)) {
				expect(T.LBrace, 'to open the abstract method implementations');
				body = [];
				while (!at(T.RBrace) && !atEnd()) {
					const before = pos;
					const member = parseDeclaration();
					if (member) body.push(member);
					if (pos === before) advance();
				}
				expect(T.RBrace);
			}
			expectSemicolon('the instantiation');
			return {
				kind: 'InstantiationDecl',
				span: span(start),
				annotations,
				type,
				args,
				name,
				...(body ? { body } : {})
			};
		}

		if (options.allowVariable && NAME_TOKENS.has(peek().kind)) {
			const name = parseName();
			const init = eat(T.Assign) ? parseInitializer() : undefined;
			expectSemicolon('the declaration');
			return {
				kind: 'VarDecl',
				span: span(start),
				annotations,
				type,
				name,
				...(init ? { init } : {})
			};
		}

		return undefined;
	}

	// -------------------------------------------------------------- annotations

	function parseAnnotations(): ast.Annotation[] {
		const annotations: ast.Annotation[] = [];
		while (at(T.At)) annotations.push(parseAnnotation());
		return annotations;
	}

	function parseAnnotation(): ast.Annotation {
		const start = here();
		expect(T.At);
		const name = parseName();

		let body: Token[] = [];
		let args: ast.Expr[] = [];
		let structured = false;

		if (at(T.LParen)) {
			// Annotation bodies are only loosely constrained by the grammar, so try
			// to read an expression list and fall back to raw tokens.
			const parsed = speculate(() => {
				const opened = here();
				expect(T.LParen);
				const list: ast.Expr[] = [];
				if (!at(T.RParen)) {
					do {
						list.push(parseExpression());
					} while (eat(T.Comma) && !at(T.RParen));
				}
				return at(T.RParen) ? (advance(), { list, opened }) : undefined;
			});
			if (parsed) {
				args = parsed.list;
			} else {
				body = readBalanced(T.LParen, T.RParen);
			}
		} else if (at(T.LBracket)) {
			structured = true;
			body = readBalanced(T.LBracket, T.RBracket);
		}

		return { kind: 'Annotation', span: span(start), name, body, args, structured };
	}

	/** Consumes a balanced bracketed run, returning the tokens inside it. */
	function readBalanced(open: T, close: T): Token[] {
		const inner: Token[] = [];
		if (!eat(open)) return inner;
		let depth = 1;
		while (!atEnd()) {
			if (at(open)) depth++;
			else if (at(close)) {
				depth--;
				if (depth === 0) {
					advance();
					return inner;
				}
			}
			inner.push(advance());
		}
		error('Unterminated annotation body.');
		return inner;
	}

	// --------------------------------------------------------------------- names

	function parseName(): ast.Name {
		const start = here();
		const dotPrefix = eat(T.Dot) !== undefined;

		if (NAME_TOKENS.has(peek().kind)) {
			const token = advance();
			return {
				kind: 'Name',
				span: span(start),
				text: token.text,
				dotPrefix,
				missing: false
			};
		}

		error(`Expected a name, found \`${describe(peek())}\`.`);
		// A zero-width synthetic name keeps the tree shape intact so that
		// completion still has a node to anchor to at the cursor.
		const at0 = peek().span.start;
		return {
			kind: 'Name',
			span: { start: at0, end: at0 },
			text: '',
			dotPrefix,
			missing: true
		};
	}

	// --------------------------------------------------------------------- types

	/** Parses a type, or returns `undefined` without consuming input. */
	function tryParseType(): ast.TypeNode | undefined {
		const start = here();
		let base: ast.TypeNode;

		switch (peek().kind) {
			case T.Bit:
			case T.Int:
			case T.Varbit: {
				const name = advance().text as 'bit' | 'int' | 'varbit';
				let size: ast.Expr | undefined;
				if (at(T.Lt)) {
					advance();
					size = parseTypeWidth();
					if (!eatCloseAngle()) error('Expected `>` to close the type width.');
				} else if (name === 'varbit') {
					error('`varbit` requires a width, as in `varbit<16>`.');
				}
				base = { kind: 'BaseType', span: span(start), name, ...(size ? { size } : {}) };
				break;
			}

			case T.Bool:
			case T.Error:
			case T.MatchKind:
			case T.StringType: {
				const text = advance().text;
				const name = (text === 'match_kind' ? 'match_kind' : text) as ast.BaseTypeName;
				base = { kind: 'BaseType', span: span(start), name };
				break;
			}

			case T.Tuple: {
				advance();
				const args = parseTypeArgumentList();
				base = { kind: 'TupleType', span: span(start), args };
				break;
			}

			case T.List: {
				// `list` is also a legal identifier, so only treat it as the list type
				// constructor when a type argument actually follows.
				if (!at(T.Lt, 1)) return undefined;
				advance();
				const args = parseTypeArgumentList();
				base = {
					kind: 'ListType',
					span: span(start),
					element: args[0] ?? { kind: 'ErrorNode', span: span(start), skipped: [] }
				};
				break;
			}

			case T.Underscore:
				advance();
				base = { kind: 'DontCareType', span: span(start) };
				break;

			case T.Dot:
			case T.Identifier:
			case T.Apply:
			case T.State:
			case T.Type: {
				if (at(T.Dot) && !NAME_TOKENS.has(peek(1).kind)) return undefined;
				const name = parseName();
				if (name.missing) return undefined;
				base = { kind: 'TypeName', span: span(start), name };
				break;
			}

			default:
				return undefined;
		}

		// Suffixes: `<...>` specialisation and `[...]` header stacks, in any order.
		for (;;) {
			if (at(T.Lt) && canBeTypeArgumentList()) {
				const args = parseTypeArgumentList();
				base = { kind: 'SpecializedType', span: span(start), base, args };
				continue;
			}
			if (at(T.LBracket)) {
				advance();
				const size = parseExpression();
				expect(T.RBracket, 'to close the header stack size');
				base = { kind: 'HeaderStackType', span: span(start), element: base, size };
				continue;
			}
			break;
		}

		return base;
	}

	/**
	 * Parses the width of `bit<>`, `int<>` or `varbit<>`.
	 *
	 * Deliberately *not* a full expression: the closing `>` would otherwise be
	 * consumed as a greater-than operator, turning `bit<48> dstAddr` into
	 * `bit<(48 > dstAddr)`. The grammar only admits an integer or a parenthesised
	 * expression here; a bare name is also accepted, since a width is commonly a
	 * `#define`d constant or a type parameter.
	 */
	function parseTypeWidth(): ast.Expr {
		if (at(T.LParen)) return parseExpression();
		const start = here();
		const token = peek();

		if (token.kind === T.Integer) {
			advance();
			return {
				kind: 'IntLiteral',
				span: span(start),
				value: token.value as ast.IntLiteral['value'],
				text: token.text
			};
		}

		if (NAME_TOKENS.has(token.kind) || token.kind === T.Dot) {
			// A dotted name is allowed so that `bit<Consts.WIDTH>` resolves, but no
			// operators: those must be parenthesised.
			const name = parseName();
			let expr: ast.Expr = { kind: 'NameExpr', span: span(start), name };
			while (at(T.Dot)) {
				const dotToken = advance();
				const member = parseName();
				expr = {
					kind: 'MemberExpr',
					span: span(start),
					object: expr,
					member,
					dotSpan: dotToken.span
				};
			}
			return expr;
		}

		error('Expected a bit width: an integer, a constant name, or a parenthesised expression.');
		return errorNode(start, new Set([T.Gt, T.Shr, T.Semicolon, T.RBrace]));
	}

	/**
	 * Decides whether a `<` opens a type argument list or is a less-than operator.
	 *
	 * Scans ahead for a matching `>` without crossing a token that cannot occur
	 * inside a type argument list. This is a heuristic, but a reliable one: the
	 * contents of a type argument list are drawn from a much smaller vocabulary
	 * than an arbitrary expression.
	 */
	function canBeTypeArgumentList(): boolean {
		let depth = 0;
		for (let offset = 0; offset < 96; offset++) {
			const kind = peek(offset).kind;
			if (kind === T.Lt) depth++;
			else if (kind === T.Gt) {
				depth--;
				if (depth === 0) return true;
			} else if (kind === T.Shr) {
				depth -= 2;
				if (depth <= 0) return true;
			} else if (
				kind === T.Semicolon ||
				kind === T.LBrace ||
				kind === T.RBrace ||
				kind === T.RParen ||
				kind === T.EOF ||
				kind === T.AndAnd ||
				kind === T.OrOr ||
				kind === T.Question
			) {
				return false;
			}
		}
		return false;
	}

	function parseTypeArgumentList(): ast.TypeNode[] {
		const args: ast.TypeNode[] = [];
		if (!eat(T.Lt)) return args;
		if (eatCloseAngle()) return args;

		do {
			const arg = tryParseType();
			if (arg) {
				args.push(arg);
			} else {
				error('Expected a type argument.');
				args.push(errorNode(here(), new Set([T.Comma, T.Gt, T.Shr])));
			}
		} while (eat(T.Comma));

		if (!eatCloseAngle()) error('Expected `>` to close the type arguments.');
		return args;
	}

	function parseOptTypeParameters(): ast.Name[] {
		const params: ast.Name[] = [];
		if (!at(T.Lt) || !canBeTypeArgumentList()) return params;
		advance();
		if (eatCloseAngle()) return params;
		do {
			params.push(parseName());
		} while (eat(T.Comma));
		if (!eatCloseAngle()) error('Expected `>` to close the type parameters.');
		return params;
	}

	function parseType(): ast.TypeNode {
		const start = here();
		const type = tryParseType();
		if (type) return type;
		error(`Expected a type, found \`${describe(peek())}\`.`);
		return errorNode(start, STOP_AT_SEMI);
	}

	// ---------------------------------------------------------------- parameters

	function parseParameterList(): ast.Parameter[] {
		const params: ast.Parameter[] = [];
		if (!expect(T.LParen, 'to open the parameter list')) return params;
		if (eat(T.RParen)) return params;

		do {
			if (at(T.RParen)) break;
			params.push(parseParameter());
		} while (eat(T.Comma));

		expect(T.RParen, 'to close the parameter list');
		return params;
	}

	function parseParameter(): ast.Parameter {
		const start = here();
		const annotations = parseAnnotations();

		let direction: ast.Direction = 'none';
		let directionSpan: Span | undefined;
		if (at(T.In) || at(T.Out) || at(T.Inout)) {
			const token = advance();
			direction = token.text as ast.Direction;
			directionSpan = token.span;
		}

		const type = parseType();
		const name = parseName();
		const defaultValue = eat(T.Assign) ? parseExpression() : undefined;

		return {
			kind: 'Parameter',
			span: span(start),
			annotations,
			direction,
			...(directionSpan ? { directionSpan } : {}),
			type,
			name,
			...(defaultValue ? { defaultValue } : {}),
			optional: annotations.some((a) => a.name.text === 'optional')
		};
	}

	// -------------------------------------------------------------- declarations

	function parseConstDecl(start: number, annotations: readonly ast.Annotation[]): ast.ConstDecl {
		expect(T.Const);
		const type = parseType();
		const name = parseName();
		const value = eat(T.Assign) ? parseInitializer() : undefined;
		expectSemicolon('the declaration');
		return {
			kind: 'ConstDecl',
			span: span(start),
			annotations,
			type,
			name,
			...(value ? { value } : {})
		};
	}

	function parseStructLikeDecl(
		start: number,
		annotations: readonly ast.Annotation[]
	): ast.StructLikeDecl {
		const keyword = advance().text as 'header' | 'header_union' | 'struct';
		const name = parseName();
		const typeParams = parseOptTypeParameters();
		const fields: ast.FieldDecl[] = [];

		if (!expect(T.LBrace, `to open the body of \`${keyword}\``)) {
			// Without an opening brace there is no body to read, and pressing on
			// would consume the following declarations as if they were fields.
			return { kind: 'StructLikeDecl', span: span(start), keyword, annotations, name, typeParams, fields };
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const fieldStart = here();
			const fieldAnnotations = parseAnnotations();
			const type = parseType();
			const fieldName = parseName();
			expectSemicolon('the field');
			fields.push({
				kind: 'FieldDecl',
				span: span(fieldStart),
				annotations: fieldAnnotations,
				type,
				name: fieldName
			});
			if (pos === before) advance();
		}
		expect(T.RBrace, `to close the body of \`${keyword}\``);

		return { kind: 'StructLikeDecl', span: span(start), keyword, annotations, name, typeParams, fields };
	}

	function parseEnumDecl(start: number, annotations: readonly ast.Annotation[]): ast.EnumDecl {
		expect(T.Enum);
		const underlying = at(T.Bit) || at(T.Int) ? tryParseType() : undefined;
		const name = parseName();
		const members = parseEnumBody(underlying !== undefined);
		return {
			kind: 'EnumDecl',
			span: span(start),
			annotations,
			name,
			...(underlying ? { underlying } : {}),
			members
		};
	}

	function parseEnumBody(serializable: boolean): ast.EnumMember[] {
		const members: ast.EnumMember[] = [];
		if (!expect(T.LBrace, 'to open the enum body')) return members;

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const memberStart = here();
			const memberAnnotations = parseAnnotations();
			const memberName = parseName();
			const value = serializable || at(T.Assign) ? (eat(T.Assign), parseExpression()) : undefined;
			members.push({
				kind: 'EnumMember',
				span: span(memberStart),
				annotations: memberAnnotations,
				name: memberName,
				...(value ? { value } : {})
			});
			if (!eat(T.Comma)) break;
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the enum body');
		return members;
	}

	function parseTypedefDecl(start: number, annotations: readonly ast.Annotation[]): ast.TypedefDecl {
		const keyword = advance().text as 'typedef' | 'type';
		const type = parseType();
		const name = parseName();
		expectSemicolon('the declaration');
		return { kind: 'TypedefDecl', span: span(start), keyword, annotations, type, name };
	}

	function parseErrorDecl(start: number): ast.ErrorDecl {
		expect(T.Error);
		const members = parseEnumBody(false);
		return { kind: 'ErrorDecl', span: span(start), members };
	}

	function parseMatchKindDecl(start: number): ast.MatchKindDecl {
		expect(T.MatchKind);
		const members = parseEnumBody(false);
		return { kind: 'MatchKindDecl', span: span(start), members };
	}

	function parseExternDecl(
		start: number,
		annotations: readonly ast.Annotation[]
	): ast.ExternObjectDecl | ast.FunctionDecl | ast.ErrorNode {
		expect(T.Extern);

		// `extern Name<T> { ... }` declares an object; anything else is a function.
		const isObject = lookahead(() => {
			if (!NAME_TOKENS.has(peek().kind)) return undefined;
			parseName();
			parseOptTypeParameters();
			return at(T.LBrace) ? true : undefined;
		});

		if (isObject) {
			const name = parseName();
			const typeParams = parseOptTypeParameters();
			const methods: ast.FunctionDecl[] = [];
			if (!expect(T.LBrace, 'to open the extern body')) {
				return { kind: 'ExternObjectDecl', span: span(start), annotations, name, typeParams, methods };
			}

			while (!at(T.RBrace) && !atEnd()) {
				const before = pos;
				const method = parseMethodPrototype(name.text);
				if (method) methods.push(method);
				if (pos === before) advance();
			}
			expect(T.RBrace, 'to close the extern body');

			return { kind: 'ExternObjectDecl', span: span(start), annotations, name, typeParams, methods };
		}

		const fn = parseFunctionPrototype(annotations, start, true, false);
		expectSemicolon('the declaration');
		return fn;
	}

	function parseMethodPrototype(externName: string): ast.FunctionDecl | undefined {
		const start = here();
		const annotations = parseAnnotations();
		const isAbstract = eat(T.Abstract) !== undefined;

		// A constructor repeats the extern's own name and has no return type.
		if (NAME_TOKENS.has(peek().kind) && peek().text === externName && at(T.LParen, 1)) {
			const name = parseName();
			const params = parseParameterList();
			expectSemicolon('the declaration');
			return {
				kind: 'FunctionDecl',
				span: span(start),
				annotations,
				isExtern: true,
				isConstructor: true,
				abstract: isAbstract,
				name,
				typeParams: [],
				params
			};
		}

		const fn = parseFunctionPrototype(annotations, start, true, isAbstract);
		expectSemicolon('the declaration');
		return fn;
	}

	function parseFunctionPrototype(
		annotations: readonly ast.Annotation[],
		start: number,
		isExtern: boolean,
		isAbstract: boolean
	): ast.FunctionDecl {
		const returnType = at(T.Void)
			? ({ kind: 'BaseType', name: 'void', span: (advance(), span(start)) } as ast.BaseTypeNode)
			: parseType();
		const name = parseName();
		const typeParams = parseOptTypeParameters();
		const params = parseParameterList();
		return {
			kind: 'FunctionDecl',
			span: span(start),
			annotations,
			isExtern,
			isConstructor: false,
			abstract: isAbstract,
			returnType,
			name,
			typeParams,
			params
		};
	}

	function parseActionDecl(start: number, annotations: readonly ast.Annotation[]): ast.ActionDecl {
		expect(T.Action);
		const name = parseName();
		const params = parseParameterList();
		const body = at(T.LBrace) ? parseBlockStatement([]) : undefined;
		if (!body) {
			error('An action must have a body.');
			expectSemicolon();
		}
		return {
			kind: 'ActionDecl',
			span: span(start),
			annotations,
			name,
			params,
			...(body ? { body } : {})
		};
	}

	function parsePackageDecl(start: number, annotations: readonly ast.Annotation[]): ast.PackageDecl {
		expect(T.Package);
		const name = parseName();
		const typeParams = parseOptTypeParameters();
		const params = parseParameterList();
		expectSemicolon('the declaration');
		return { kind: 'PackageDecl', span: span(start), annotations, name, typeParams, params };
	}

	function parseValueSetDecl(start: number, annotations: readonly ast.Annotation[]): ast.ValueSetDecl {
		expect(T.ValueSet);
		const args = parseTypeArgumentList();
		const elementType = args[0] ?? ({ kind: 'ErrorNode', span: span(start), skipped: [] } as ast.ErrorNode);
		expect(T.LParen, 'to open the value set size');
		const size = parseExpression();
		expect(T.RParen, 'to close the value set size');
		const name = parseName();
		expectSemicolon('the declaration');
		return { kind: 'ValueSetDecl', span: span(start), annotations, elementType, size, name };
	}

	// -------------------------------------------------------------------- parser

	function parseParserDecl(
		start: number,
		annotations: readonly ast.Annotation[]
	): ast.ParserDecl | ast.ParserTypeDecl {
		expect(T.Parser);
		const name = parseName();
		const typeParams = parseOptTypeParameters();
		const params = parseParameterList();

		// `parser P(...);` declares a parser *type*, with no body.
		if (eat(T.Semicolon)) {
			return { kind: 'ParserTypeDecl', span: span(start), annotations, name, typeParams, params };
		}

		const constructorParams = at(T.LParen) ? parseParameterList() : [];
		const bodyStart = here();
		const locals: ast.Decl[] = [];
		const states: ast.ParserState[] = [];

		if (!expect(T.LBrace, 'to open the parser body')) {
			return {
				kind: 'ParserDecl', span: span(start), annotations, name, typeParams, params,
				constructorParams, locals, states, bodySpan: { start: bodyStart, end: lastEnd() }
			};
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const memberAnnotations = parseAnnotations();

			if (at(T.State)) {
				states.push(parseParserState(here(), memberAnnotations));
			} else {
				const local = parseParserLocal(here(), memberAnnotations);
				if (local) locals.push(local);
			}

			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the parser body');

		return {
			kind: 'ParserDecl',
			span: span(start),
			annotations,
			name,
			typeParams,
			params,
			constructorParams,
			locals,
			states,
			bodySpan: { start: bodyStart, end: lastEnd() }
		};
	}

	function parseParserLocal(
		start: number,
		annotations: readonly ast.Annotation[]
	): ast.Decl | undefined {
		if (at(T.Const)) return parseConstDecl(start, annotations);
		if (at(T.ValueSet)) return parseValueSetDecl(start, annotations);

		const decl = parseTypedDeclaration(start, annotations, { allowVariable: true });
		if (decl) return decl;

		error(`Expected a parser state or a local declaration, found \`${describe(peek())}\`.`);
		return errorNode(start, new Set([T.Semicolon, T.RBrace, T.State]));
	}

	function parseParserState(start: number, annotations: readonly ast.Annotation[]): ast.ParserState {
		expect(T.State);
		const name = parseName();
		const bodyStart = here();
		const statements: ast.Stmt[] = [];
		let transition: ast.TransitionStmt | undefined;
		/** Set once whatever follows the transition has been reported. */
		let trailing = false;

		if (!expect(T.LBrace, 'to open the state body')) {
			return {
				kind: 'ParserState', span: span(start), annotations, name, statements,
				bodySpan: { start: bodyStart, end: lastEnd() }
			};
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;

			if (at(T.Transition)) {
				if (transition) error('A parser state can only have one `transition` statement.');
				transition = parseTransitionStatement();
				continue;
			}

			// The grammar puts the transition last and gives it no trailing `;`,
			// so anything after it is an error. Report only the first such token
			// -- p4c stops at it too -- but keep parsing so the rest of the state
			// still contributes symbols.
			if (transition && !trailing) {
				trailing = true;
				error(
					at(T.Semicolon)
						? 'A parser state takes no `;` after its `transition` statement.'
						: 'The `transition` statement must be the last statement in a parser state.'
				);
			}

			const stmt = parseStatementOrDeclaration();
			if (stmt) statements.push(stmt);
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the state body');

		return {
			kind: 'ParserState',
			span: span(start),
			annotations,
			name,
			statements,
			...(transition ? { transition } : {}),
			bodySpan: { start: bodyStart, end: lastEnd() }
		};
	}

	function parseTransitionStatement(): ast.TransitionStmt {
		const start = here();
		const keyword = advance();

		if (at(T.Select)) {
			const select = parseSelectExpression();
			// A `transition select(...) { }` ends at its `}`; p4c rejects a `;`
			// there. Consume it anyway so the state body still parses.
			if (at(T.Semicolon)) {
				error('A `transition select` block takes no `;` after its closing `}`.', peek().span);
				advance();
			}
			return { kind: 'TransitionStmt', span: span(start), select, keywordSpan: keyword.span };
		}

		const target = parseName();
		expectSemicolon();
		return { kind: 'TransitionStmt', span: span(start), target, keywordSpan: keyword.span };
	}

	function parseSelectExpression(): ast.SelectExpr {
		const start = here();
		expect(T.Select);

		const keysStart = here();
		const keys: ast.Expr[] = [];
		expect(T.LParen, 'to open the select keys');
		if (!at(T.RParen)) {
			do {
				if (at(T.RParen)) break;
				keys.push(parseExpression());
			} while (eat(T.Comma));
		}
		expect(T.RParen, 'to close the select keys');
		const keysSpan: Span = { start: keysStart, end: lastEnd() };

		const casesStart = here();
		const cases: ast.SelectCase[] = [];
		if (!expect(T.LBrace, 'to open the select cases')) {
			return {
				kind: 'SelectExpr', span: span(start), keys, cases, keysSpan,
				casesSpan: { start: casesStart, end: lastEnd() }
			};
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			cases.push(parseSelectCase());
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the select cases');
		const casesSpan: Span = { start: casesStart, end: lastEnd() };

		return { kind: 'SelectExpr', span: span(start), keys, cases, keysSpan, casesSpan };
	}

	function parseSelectCase(): ast.SelectCase {
		const start = here();
		const { keyset, isDefault } = parseKeysetExpression();
		expect(T.Colon, 'between a select label and its target state');
		const target = parseName();
		expectSemicolon('the select case');
		return { kind: 'SelectCase', span: span(start), keyset, target, isDefault };
	}

	/**
	 * Parses a keyset: a single value, a tuple of values, `default`, or `_`, with
	 * optional `&&&` masks and `..` ranges.
	 */
	function parseKeysetExpression(): { keyset: ast.Expr[]; isDefault: boolean } {
		if (at(T.Default) || at(T.Underscore)) {
			const start = here();
			const isUnderscore = at(T.Underscore);
			advance();
			return {
				keyset: [
					isUnderscore
						? { kind: 'DontCareExpr', span: span(start) }
						: { kind: 'DefaultExpr', span: span(start) }
				],
				isDefault: true
			};
		}

		if (at(T.LParen)) {
			// A parenthesised keyset list, matching a tuple-valued select key.
			const tuple = speculate(() => {
				advance();
				const list: ast.Expr[] = [];
				if (!at(T.RParen)) {
					do {
						if (at(T.RParen)) break;
						list.push(parseSimpleKeyset());
					} while (eat(T.Comma));
				}
				return at(T.RParen) ? (advance(), list) : undefined;
			});
			if (tuple) {
				return {
					keyset: tuple,
					isDefault: tuple.length > 0 && tuple.every((e) => e.kind === 'DontCareExpr' || e.kind === 'DefaultExpr')
				};
			}
		}

		const single = parseSimpleKeyset();
		return {
			keyset: [single],
			isDefault: single.kind === 'DefaultExpr' || single.kind === 'DontCareExpr'
		};
	}

	function parseSimpleKeyset(): ast.Expr {
		const start = here();

		if (at(T.Default)) {
			advance();
			return { kind: 'DefaultExpr', span: span(start) };
		}
		if (at(T.Underscore)) {
			advance();
			return { kind: 'DontCareExpr', span: span(start) };
		}

		const value = parseExpression();

		if (at(T.Mask)) {
			advance();
			const mask = parseExpression();
			return { kind: 'MaskExpr', span: span(start), value, mask };
		}
		if (at(T.DotDot)) {
			advance();
			const hi = parseExpression();
			return { kind: 'RangeExpr', span: span(start), lo: value, hi };
		}

		return value;
	}

	// ------------------------------------------------------------------- control

	function parseControlDecl(
		start: number,
		annotations: readonly ast.Annotation[]
	): ast.ControlDecl | ast.ControlTypeDecl {
		expect(T.Control);
		const name = parseName();
		const typeParams = parseOptTypeParameters();
		const params = parseParameterList();

		if (eat(T.Semicolon)) {
			return { kind: 'ControlTypeDecl', span: span(start), annotations, name, typeParams, params };
		}

		const constructorParams = at(T.LParen) ? parseParameterList() : [];
		const bodyStart = here();
		const locals: ast.Decl[] = [];
		let body: ast.BlockStmt | undefined;

		if (!expect(T.LBrace, 'to open the control body')) {
			return {
				kind: 'ControlDecl', span: span(start), annotations, name, typeParams, params,
				constructorParams, locals, bodySpan: { start: bodyStart, end: lastEnd() }
			};
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;

			if (at(T.Apply) && at(T.LBrace, 1)) {
				advance();
				body = parseBlockStatement([]);
				continue;
			}

			const local = parseControlLocal();
			if (local) locals.push(local);
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the control body');

		return {
			kind: 'ControlDecl',
			span: span(start),
			annotations,
			name,
			typeParams,
			params,
			constructorParams,
			locals,
			...(body ? { body } : {}),
			bodySpan: { start: bodyStart, end: lastEnd() }
		};
	}

	function parseControlLocal(): ast.Decl | undefined {
		const start = here();
		const annotations = parseAnnotations();

		if (at(T.Const)) return parseConstDecl(start, annotations);
		if (at(T.Action)) return parseActionDecl(start, annotations);
		if (at(T.Table)) return parseTableDecl(start, annotations);

		const decl = parseTypedDeclaration(start, annotations, { allowVariable: true });
		if (decl) return decl;

		error(`Expected a local declaration or \`apply\`, found \`${describe(peek())}\`.`);
		return errorNode(start, new Set([T.Semicolon, T.RBrace, T.Apply, T.Action, T.Table]));
	}

	// --------------------------------------------------------------------- table

	function parseTableDecl(start: number, annotations: readonly ast.Annotation[]): ast.TableDecl {
		expect(T.Table);
		const name = parseName();
		const bodyStart = here();
		const properties: ast.TableProperty[] = [];

		if (!expect(T.LBrace, 'to open the table body')) {
			return {
				kind: 'TableDecl', span: span(start), annotations, name, properties,
				bodySpan: { start: bodyStart, end: lastEnd() }
			};
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const property = parseTableProperty();
			if (property) properties.push(property);
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the table body');

		return {
			kind: 'TableDecl',
			span: span(start),
			annotations,
			name,
			properties,
			bodySpan: { start: bodyStart, end: lastEnd() }
		};
	}

	function parseTableProperty(): ast.TableProperty | undefined {
		const start = here();
		const annotations = parseAnnotations();
		const isConst = eat(T.Const) !== undefined;

		// `key`, `actions` and `entries` are contextual: they are only property
		// keywords when immediately followed by `= {`.
		const word = peek();
		const isPropertyName = NAME_TOKENS.has(word.kind);
		const followedByBlock = at(T.Assign, 1) && at(T.LBrace, 2);

		if (isPropertyName && followedByBlock && word.text === 'key') {
			advance();
			advance();
			const bodyStart = here();
			const elements = parseKeyElements();
			return { kind: 'KeyProperty', span: span(start), elements, bodySpan: { start: bodyStart, end: lastEnd() } };
		}

		if (isPropertyName && followedByBlock && word.text === 'actions') {
			advance();
			advance();
			const bodyStart = here();
			const actions = parseActionList();
			return { kind: 'ActionsProperty', span: span(start), actions, bodySpan: { start: bodyStart, end: lastEnd() } };
		}

		if (isPropertyName && followedByBlock && word.text === 'entries') {
			advance();
			advance();
			const bodyStart = here();
			const entries = parseEntriesList();
			return {
				kind: 'EntriesProperty',
				span: span(start),
				isConst,
				entries,
				bodySpan: { start: bodyStart, end: lastEnd() }
			};
		}

		if (isPropertyName && at(T.Assign, 1)) {
			const name = parseName();
			advance();
			const value = parseInitializer();
			expectSemicolon('the property');
			return { kind: 'GenericProperty', span: span(start), annotations, isConst, name, value };
		}

		error(`Expected a table property, found \`${describe(peek())}\`.`);
		errorNode(start, STOP_AT_BRACE);
		return undefined;
	}

	function parseKeyElements(): ast.KeyElement[] {
		const elements: ast.KeyElement[] = [];
		if (!expect(T.LBrace, 'to open the key list')) return elements;

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const start = here();
			const expr = parseExpression();
			expect(T.Colon, 'between a key expression and its match kind');
			const matchKind = parseName();
			const annotations = parseAnnotations();
			expectSemicolon('the key element');
			elements.push({ kind: 'KeyElement', span: span(start), expr, matchKind, annotations });
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the key list');
		return elements;
	}

	function parseActionList(): ast.ActionRef[] {
		const actions: ast.ActionRef[] = [];
		if (!expect(T.LBrace, 'to open the action list')) return actions;

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			actions.push(parseActionRef());
			expectSemicolon('the action');
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the action list');
		return actions;
	}

	function parseActionRef(): ast.ActionRef {
		const start = here();
		const annotations = parseAnnotations();
		const name = parseName();
		const args = at(T.LParen) ? parseArgumentList() : [];
		return { kind: 'ActionRef', span: span(start), annotations, name, args };
	}

	function parseEntriesList(): ast.TableEntry[] {
		const entries: ast.TableEntry[] = [];
		if (!expect(T.LBrace, 'to open the entries list')) return entries;

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const start = here();
			eat(T.Const);

			let priority: ast.Expr | undefined;
			if (NAME_TOKENS.has(peek().kind) && peek().text === 'priority' && at(T.Assign, 1)) {
				advance();
				advance();
				priority = parseExpression();
				expect(T.Colon, 'after an entry priority');
			}

			const { keyset } = parseKeysetExpression();
			expect(T.Colon, 'between an entry keyset and its action');
			const action = parseActionRef();
			parseAnnotations();
			expectSemicolon('the entry');

			entries.push({
				kind: 'TableEntry',
				span: span(start),
				keyset,
				action,
				...(priority ? { priority } : {})
			});
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the entries list');
		return entries;
	}

	// ---------------------------------------------------------------- statements

	function parseBlockStatement(annotations: readonly ast.Annotation[]): ast.BlockStmt {
		const start = here();
		const statements: ast.Stmt[] = [];
		if (!expect(T.LBrace, 'to open a block')) {
			return { kind: 'BlockStmt', span: span(start), annotations, statements };
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const stmt = parseStatementOrDeclaration();
			if (stmt) statements.push(stmt);
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close a block');
		return { kind: 'BlockStmt', span: span(start), annotations, statements };
	}

	function parseStatementOrDeclaration(): ast.Stmt | undefined {
		const start = here();
		const annotations = parseAnnotations();

		switch (peek().kind) {
			case T.Semicolon:
				advance();
				return { kind: 'EmptyStmt', span: span(start) };

			case T.LBrace:
				return parseBlockStatement(annotations);

			case T.If:
				return parseIfStatement(start);

			case T.Switch:
				return parseSwitchStatement(start);

			case T.Return: {
				advance();
				const value = at(T.Semicolon) ? undefined : parseExpression();
				expectSemicolon();
				return { kind: 'ReturnStmt', span: span(start), ...(value ? { value } : {}) };
			}

			case T.Exit:
				advance();
				expectSemicolon();
				return { kind: 'ExitStmt', span: span(start) };

			case T.Transition: {
				// Only parser states take a transition, and parseParserState consumes
				// it before getting here. Skip the whole statement so a `select`
				// body does not produce a cascade of errors.
				error('A `transition` statement is only allowed in a parser state.');
				parseTransitionStatement();
				return { kind: 'ErrorNode', span: span(start), skipped: [] };
			}

			case T.Const:
				return parseConstDecl(start, annotations);

			default:
				break;
		}

		// A declaration and an expression statement both begin with an identifier.
		// Try the declaration reading first: `a b;` and `a<b> c;` are only ever
		// declarations, while `a.b = c;` and `a();` are only ever statements.
		const declaration = speculate(() => {
			const type = tryParseType();
			if (!type) return undefined;
			if (!NAME_TOKENS.has(peek().kind)) return undefined;
			const name = parseName();
			if (name.missing) return undefined;
			// Must be followed by `;` or `=` to be a variable declaration.
			if (!at(T.Semicolon) && !at(T.Assign)) return undefined;
			return { type, name };
		});

		if (declaration) {
			const init = eat(T.Assign) ? parseInitializer() : undefined;
			expectSemicolon();
			return {
				kind: 'VarDecl',
				span: span(start),
				annotations,
				type: declaration.type,
				name: declaration.name,
				...(init ? { init } : {})
			};
		}

		// `x.apply(...)` is left to the expression parser. The grammar has a
		// separate `directApplication` production for invoking a control without
		// instantiating it, but it is spelled exactly like a table apply, and which
		// one is meant depends on whether `x` names a type -- unknowable here.
		// Parsing both as a method call lets name resolution decide.

		if (!EXPRESSION_START.has(peek().kind)) {
			error(`Expected a statement, found \`${describe(peek())}\`.`);
			return errorNode(start, STOP_AT_SEMI);
		}

		const expr = parseExpression();

		if (ASSIGN_OPERATORS.has(peek().kind)) {
			advance();
			const value = parseInitializer();
			expectSemicolon();
			return { kind: 'AssignStmt', span: span(start), target: expr, value };
		}

		expectSemicolon();
		return { kind: 'CallStmt', span: span(start), call: expr };
	}

	function parseIfStatement(start: number): ast.IfStmt {
		expect(T.If);
		expect(T.LParen, 'to open the condition');
		const condition = parseExpression();
		expect(T.RParen, 'to close the condition');

		const then = parseStatementOrDeclaration() ?? errorNode(here(), STOP_AT_SEMI);
		const otherwise = eat(T.Else)
			? (parseStatementOrDeclaration() ?? errorNode(here(), STOP_AT_SEMI))
			: undefined;

		return {
			kind: 'IfStmt',
			span: span(start),
			condition,
			then,
			...(otherwise ? { otherwise } : {})
		};
	}

	function parseSwitchStatement(start: number): ast.SwitchStmt {
		expect(T.Switch);
		expect(T.LParen, 'to open the switch subject');
		const subject = parseExpression();
		expect(T.RParen, 'to close the switch subject');
		const cases: ast.SwitchCase[] = [];
		if (!expect(T.LBrace, 'to open the switch body')) {
			return { kind: 'SwitchStmt', span: span(start), subject, cases };
		}

		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			const caseStart = here();

			let label: ast.Expr | undefined;
			if (at(T.Default)) advance();
			else label = parseExpression();

			expect(T.Colon, 'after a switch label');
			const body = at(T.LBrace) ? parseBlockStatement([]) : undefined;

			cases.push({
				kind: 'SwitchCase',
				span: span(caseStart),
				...(label ? { label } : {}),
				...(body ? { body } : {})
			});
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close the switch body');
		return { kind: 'SwitchStmt', span: span(start), subject, cases };
	}

	// --------------------------------------------------------------- expressions

	/**
	 * An initializer is an expression, but also admits the `...` "rest" form and
	 * brace-enclosed list and struct literals.
	 */
	function parseInitializer(): ast.Expr {
		return parseExpression();
	}

	function parseExpression(): ast.Expr {
		return parseTernaryExpression();
	}

	function parseTernaryExpression(): ast.Expr {
		const start = here();
		const condition = parseBinaryExpression(0);

		if (at(T.Question)) {
			advance();
			const whenTrue = parseTernaryExpression();
			expect(T.Colon, 'in a conditional expression');
			const whenFalse = parseTernaryExpression();
			return { kind: 'TernaryExpr', span: span(start), condition, whenTrue, whenFalse };
		}

		return condition;
	}

	function parseBinaryExpression(level: number): ast.Expr {
		if (level >= BINARY_PRECEDENCE.length) return parseUnaryExpression();

		const start = here();
		let left = parseBinaryExpression(level + 1);

		for (;;) {
			const kind = peek().kind;
			if (!BINARY_PRECEDENCE[level]!.includes(kind)) return left;

			const operatorToken = advance();
			const operator = BINARY_OPERATOR_TEXT[kind]!;
			const right = parseBinaryExpression(level + 1);
			left = {
				kind: 'BinaryExpr',
				span: span(start),
				operator,
				operatorSpan: operatorToken.span,
				left,
				right
			};
		}
	}

	function parseUnaryExpression(): ast.Expr {
		const start = here();

		if (at(T.Bang) || at(T.Tilde) || at(T.Minus) || at(T.Plus)) {
			const operator = advance().text as '!' | '~' | '-' | '+';
			const operand = parseUnaryExpression();
			return { kind: 'UnaryExpr', span: span(start), operator, operand };
		}

		return parsePostfixExpression(parsePrimaryExpression());
	}

	function parsePostfixExpression(base: ast.Expr): ast.Expr {
		let expr = base;
		const start = expr.span.start;

		for (;;) {
			if (at(T.Dot)) {
				const dotToken = advance();
				const member = parseName();
				expr = {
					kind: 'MemberExpr',
					span: span(start),
					object: expr,
					member,
					dotSpan: dotToken.span
				};
				continue;
			}

			if (at(T.LBracket)) {
				advance();
				const first = parseExpression();
				if (eat(T.Colon)) {
					const lo = parseExpression();
					expect(T.RBracket, 'to close a bit slice');
					expr = { kind: 'SliceExpr', span: span(start), value: expr, hi: first, lo };
				} else {
					expect(T.RBracket, 'to close an index');
					expr = { kind: 'IndexExpr', span: span(start), array: expr, index: first };
				}
				continue;
			}

			// An explicit type argument list, as in `packet.lookahead<bit<16>>()`.
			if (at(T.Lt) && canBeTypeArgumentList() && looksLikeGenericCall()) {
				const typeArgs = parseTypeArgumentList();
				const argsStart = here();
				const args = parseArgumentList();
				expr = {
					kind: 'CallExpr',
					span: span(start),
					callee: expr,
					typeArgs,
					args,
					argsSpan: { start: argsStart, end: lastEnd() }
				};
				continue;
			}

			if (at(T.LParen)) {
				const argsStart = here();
				const args = parseArgumentList();
				expr = {
					kind: 'CallExpr',
					span: span(start),
					callee: expr,
					typeArgs: [],
					args,
					argsSpan: { start: argsStart, end: lastEnd() }
				};
				continue;
			}

			return expr;
		}
	}

	/** True when a `<` here is followed by a matching `>` and then a `(`. */
	function looksLikeGenericCall(): boolean {
		let depth = 0;
		for (let offset = 0; offset < 96; offset++) {
			const kind = peek(offset).kind;
			if (kind === T.Lt) depth++;
			else if (kind === T.Gt) {
				depth--;
				if (depth === 0) return peek(offset + 1).kind === T.LParen;
			} else if (kind === T.Shr) {
				depth -= 2;
				if (depth <= 0) return peek(offset + 1).kind === T.LParen;
			} else if (kind === T.Semicolon || kind === T.LBrace || kind === T.EOF) {
				return false;
			}
		}
		return false;
	}

	function parsePrimaryExpression(): ast.Expr {
		const start = here();
		const token = peek();

		switch (token.kind) {
			case T.Integer:
				advance();
				return {
					kind: 'IntLiteral',
					span: span(start),
					value: token.value as ast.IntLiteral['value'],
					text: token.text
				};

			case T.String:
				advance();
				return { kind: 'StringLiteral', span: span(start), value: token.value as string };

			case T.True:
			case T.False:
				advance();
				return { kind: 'BoolLiteral', span: span(start), value: token.kind === T.True };

			case T.This:
				advance();
				return { kind: 'ThisExpr', span: span(start) };

			case T.Underscore:
				advance();
				return { kind: 'DontCareExpr', span: span(start) };

			case T.DotDotDot:
				advance();
				return { kind: 'DotsExpr', span: span(start) };

			case T.InvalidHeader:
				advance();
				return { kind: 'InvalidHeaderExpr', span: span(start) };

			case T.Default:
				advance();
				return { kind: 'DefaultExpr', span: span(start) };

			case T.Error: {
				// `error.NoError` -- the `error` type used as an expression namespace.
				advance();
				return {
					kind: 'NameExpr',
					span: span(start),
					name: { kind: 'Name', span: span(start), text: 'error', dotPrefix: false, missing: false }
				};
			}

			case T.LBrace:
				return parseBraceExpression(start);

			case T.LParen:
				return parseParenOrCast(start);

			default:
				break;
		}

		if (NAME_TOKENS.has(token.kind) || token.kind === T.Dot) {
			const name = parseName();
			return { kind: 'NameExpr', span: span(start), name };
		}

		error(`Expected an expression, found \`${describe(token)}\`.`);
		return errorNode(start, new Set([T.Semicolon, T.RBrace, T.RParen, T.Comma, T.Colon]));
	}

	/** `{ a, b }`, `{ f = v }`, or `{ f = v, ... }`. */
	function parseBraceExpression(start: number): ast.Expr {
		expect(T.LBrace);

		// A struct literal is recognised by `name =` in its first element.
		const isStruct = NAME_TOKENS.has(peek().kind) && at(T.Assign, 1);

		if (isStruct) {
			const fields: ast.StructField[] = [];
			let hasDots = false;

			while (!at(T.RBrace) && !atEnd()) {
				const before = pos;
				if (at(T.DotDotDot)) {
					advance();
					hasDots = true;
				} else {
					const fieldStart = here();
					const name = parseName();
					expect(T.Assign, 'in a structure literal');
					const value = parseExpression();
					fields.push({ kind: 'StructField', span: span(fieldStart), name, value });
				}
				if (!eat(T.Comma)) break;
				if (pos === before) advance();
			}

			expect(T.RBrace, 'to close a structure literal');
			return { kind: 'StructExpr', span: span(start), fields, hasDots };
		}

		const elements: ast.Expr[] = [];
		while (!at(T.RBrace) && !atEnd()) {
			const before = pos;
			elements.push(parseExpression());
			if (!eat(T.Comma)) break;
			if (pos === before) advance();
		}

		expect(T.RBrace, 'to close a list literal');
		return { kind: 'ListExpr', span: span(start), elements };
	}

	/**
	 * Disambiguates `(expr)` from `(Type)expr`.
	 *
	 * When the parenthesised content is unmistakably a type -- `bit<32>`, a
	 * specialised type, a header stack -- this is a cast. When it is a bare name,
	 * the grammar is genuinely ambiguous without knowing whether that name is a
	 * type. The reading chosen here is the one that occurs in practice, and the
	 * discarded alternative is recorded on the node for name resolution to check.
	 */
	function parseParenOrCast(start: number): ast.Expr {
		const cast = speculate(() => {
			advance(); // `(`
			const type = tryParseType();
			if (!type) return undefined;
			if (!at(T.RParen)) return undefined;

			const isBareName = type.kind === 'TypeName';
			const next = peek(1).kind;

			if (isBareName) {
				// `(a) + b` and `(a) - b` read far more naturally as arithmetic on a
				// parenthesised value than as a cast of a signed literal, so those two
				// operators are left to the expression parser.
				if (next === T.Plus || next === T.Minus) return undefined;
				if (!EXPRESSION_START.has(next)) return undefined;
			} else if (!EXPRESSION_START.has(next)) {
				return undefined;
			}

			advance(); // `)`
			return type;
		});

		if (cast) {
			const operand = parseUnaryExpression();
			return { kind: 'CastExpr', span: span(start), type: cast, operand };
		}

		expect(T.LParen);
		const inner = parseExpression();
		expect(T.RParen, 'to close a parenthesised expression');

		// Record the discarded cast reading when the content was a bare name.
		const castCandidate =
			inner.kind === 'NameExpr' && EXPRESSION_START.has(peek().kind) ? inner.name : undefined;

		return {
			kind: 'ParenExpr',
			span: span(start),
			inner,
			...(castCandidate ? { castCandidate } : {})
		};
	}

	function parseArgumentList(): ast.Argument[] {
		const args: ast.Argument[] = [];
		if (!expect(T.LParen, 'to open an argument list')) return args;
		if (eat(T.RParen)) return args;

		do {
			if (at(T.RParen)) break;
			const start = here();

			// The `name = value` form for named arguments.
			if (NAME_TOKENS.has(peek().kind) && at(T.Assign, 1)) {
				const name = parseName();
				advance();
				const value = parseExpression();
				args.push({ kind: 'Argument', span: span(start), name, value });
				continue;
			}

			const value = parseExpression();
			args.push({ kind: 'Argument', span: span(start), value });
		} while (eat(T.Comma));

		expect(T.RParen, 'to close an argument list');
		return args;
	}
}
