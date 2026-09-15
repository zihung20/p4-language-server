import { lex } from '../lexer/lexer.js';
import { T, type Span, type Token } from '../lexer/token.js';

export interface MacroDef {
	readonly name: string;
	/** Parameter names, or `undefined` for an object-like macro. */
	readonly params?: readonly string[];
	readonly body: readonly Token[];
	/** Span of the macro name in the `#define` directive. */
	readonly nameSpan: Span;
	/** Span of the whole directive. */
	readonly span: Span;
	/** Raw body text, for hover. */
	readonly bodyText: string;
}

export interface IncludeDirective {
	/** The text between the delimiters, e.g. `core.p4`. */
	readonly target: string;
	/** True for `<angle>` form, false for `"quoted"` form. */
	readonly system: boolean;
	/** Span of the whole directive. */
	readonly span: Span;
	/** Span of just the target, for go-to-definition and completion. */
	readonly targetSpan: Span;
}

export interface PreprocDiagnostic {
	readonly span: Span;
	readonly message: string;
	readonly severity: 'error' | 'warning';
}

export interface PreprocessResult {
	/** Active tokens with directives removed and macros expanded. */
	readonly tokens: readonly Token[];
	readonly includes: readonly IncludeDirective[];
	readonly macros: ReadonlyMap<string, MacroDef>;
	/** Regions excluded by `#if`/`#ifdef`, for greying out in the editor. */
	readonly inactiveRanges: readonly Span[];
	readonly diagnostics: readonly PreprocDiagnostic[];
}

export interface PreprocessOptions {
	/** Macros considered already defined, e.g. from the compiler's command line. */
	readonly predefined?: ReadonlyMap<string, MacroDef>;
}

const MAX_EXPANSION_DEPTH = 32;

/**
 * Operator precedence for `#if` conditions, lowest binding first.
 *
 * Module scope rather than function scope: the recursive helpers inside
 * `evaluateCondition` run before a `const` declared alongside them would leave
 * its temporal dead zone.
 */
const PRECEDENCE: ReadonlyArray<readonly T[]> = [
	[T.OrOr],
	[T.AndAnd],
	[T.Pipe],
	[T.Caret],
	[T.Amp],
	[T.Eq, T.Ne],
	[T.Lt, T.Gt, T.Le, T.Ge],
	[T.Shl, T.Shr],
	[T.Plus, T.Minus],
	[T.Star, T.Slash, T.Percent]
];

/**
 * Runs the C preprocessor over an already-lexed P4 file.
 *
 * Unlike a C preprocessor this does *not* splice included files into the token
 * stream. `#include` is recorded as an edge for the include graph to resolve,
 * and name resolution later treats the included file's top-level scope as an
 * imported scope. Keeping the current file's tokens untouched is what lets
 * every position in the file stay exact.
 */
export function preprocess(text: string, options: PreprocessOptions = {}): PreprocessResult {
	const { tokens: rawTokens } = lex(text);

	const macros = new Map<string, MacroDef>(options.predefined ?? []);
	const includes: IncludeDirective[] = [];
	const inactiveRanges: Span[] = [];
	const diagnostics: PreprocDiagnostic[] = [];
	const output: Token[] = [];

	/**
	 * One frame per open `#if`. `taken` records whether any branch of this
	 * conditional has been active yet, so a later `#elif` knows to stay off.
	 */
	interface Frame {
		readonly directiveSpan: Span;
		active: boolean;
		taken: boolean;
		sawElse: boolean;
		/** Start of the current inactive run, if any. */
		inactiveStart?: number;
	}
	const stack: Frame[] = [];
	const isActive = (): boolean => stack.every((f) => f.active);

	for (let i = 0; i < rawTokens.length; i++) {
		const token = rawTokens[i]!;

		if (token.kind === T.EOF) {
			closeDanglingInactive(token.span.start);
			output.push(token);
			break;
		}

		if (token.kind === T.Directive) {
			handleDirective(token);
			continue;
		}

		if (!isActive()) continue;

		if (token.kind === T.Identifier && macros.has(token.text)) {
			i = expandMacroAt(rawTokens, i, output) - 1;
			continue;
		}

		output.push(token);
	}

	for (const frame of stack) {
		diagnostics.push({
			span: frame.directiveSpan,
			message: 'Unterminated conditional directive; `#endif` is missing.',
			severity: 'error'
		});
	}

	return { tokens: output, includes, macros, inactiveRanges, diagnostics };

	// ---------------------------------------------------------------- directives

	function handleDirective(token: Token): void {
		const body = token.text.replace(/^\s*#\s*/, '');
		const match = /^([A-Za-z_][A-Za-z0-9_]*)?/.exec(body);
		const name = match?.[1] ?? '';
		// Offset of the start of the argument text within the original document.
		const argOffset = token.span.start + (token.text.length - body.length) + name.length;
		const args = body.slice(name.length);

		switch (name) {
			case 'include':
				if (isActive()) handleInclude(args, argOffset, token.span);
				return;

			case 'define':
				if (isActive()) handleDefine(args, argOffset, token.span);
				return;

			case 'undef':
				if (isActive()) {
					const undefName = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(args)?.[1];
					if (undefName) macros.delete(undefName);
				}
				return;

			case 'if':
			case 'ifdef':
			case 'ifndef': {
				const parentActive = isActive();
				let value: boolean;
				if (name === 'if') {
					value = parentActive ? evaluateCondition(args, argOffset) : false;
				} else {
					const target = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(args)?.[1];
					const defined = target !== undefined && macros.has(target);
					value = name === 'ifdef' ? defined : !defined;
				}
				const active = parentActive && value;
				stack.push({ directiveSpan: token.span, active, taken: active, sawElse: false });
				if (parentActive && !active) beginInactive(token.span.end);
				return;
			}

			case 'elif':
			case 'else': {
				const frame = stack[stack.length - 1];
				if (!frame) {
					diagnostics.push({
						span: token.span,
						message: `\`#${name}\` without a matching \`#if\`.`,
						severity: 'error'
					});
					return;
				}
				if (frame.sawElse) {
					diagnostics.push({
						span: token.span,
						message: `\`#${name}\` after \`#else\`.`,
						severity: 'error'
					});
					return;
				}
				if (name === 'else') frame.sawElse = true;

				endInactive(frame, token.span.start);

				const parentActive = stack.slice(0, -1).every((f) => f.active);
				const branch = frame.taken
					? false
					: name === 'else'
						? true
						: parentActive && evaluateCondition(args, argOffset);

				frame.active = parentActive && branch;
				if (frame.active) frame.taken = true;
				else if (parentActive) beginInactive(token.span.end);
				return;
			}

			case 'endif': {
				const frame = stack.pop();
				if (!frame) {
					diagnostics.push({
						span: token.span,
						message: '`#endif` without a matching `#if`.',
						severity: 'error'
					});
					return;
				}
				endInactive(frame, token.span.start);
				return;
			}

			case 'error':
				if (isActive()) {
					diagnostics.push({
						span: token.span,
						message: args.trim() || '#error',
						severity: 'error'
					});
				}
				return;

			case 'warning':
				if (isActive()) {
					diagnostics.push({
						span: token.span,
						message: args.trim() || '#warning',
						severity: 'warning'
					});
				}
				return;

			case 'pragma':
			case 'line':
			case 'region':
			case 'endregion':
				return;

			default:
				if (isActive() && name !== '') {
					diagnostics.push({
						span: token.span,
						message: `Unknown preprocessor directive \`#${name}\`.`,
						severity: 'warning'
					});
				}
		}
	}

	function beginInactive(start: number): void {
		const frame = stack[stack.length - 1];
		if (frame && frame.inactiveStart === undefined) frame.inactiveStart = start;
	}

	function endInactive(frame: Frame, end: number): void {
		if (frame.inactiveStart !== undefined) {
			if (end > frame.inactiveStart) {
				inactiveRanges.push({ start: frame.inactiveStart, end });
			}
			frame.inactiveStart = undefined;
		}
	}

	function closeDanglingInactive(end: number): void {
		for (const frame of stack) endInactive(frame, end);
	}

	function handleInclude(args: string, argOffset: number, span: Span): void {
		const angle = /^\s*<([^>]*)>/.exec(args);
		const quoted = /^\s*"([^"]*)"/.exec(args);
		const match = angle ?? quoted;
		if (!match) {
			diagnostics.push({
				span,
				message: '`#include` expects `<file>` or `"file"`.',
				severity: 'error'
			});
			return;
		}
		// +1 to skip the opening delimiter.
		const targetStart = argOffset + match[0].length - match[1]!.length - 1;
		includes.push({
			target: match[1]!,
			system: angle !== null,
			span,
			targetSpan: { start: targetStart, end: targetStart + match[1]!.length }
		});
	}

	function handleDefine(args: string, argOffset: number, span: Span): void {
		const nameMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(args);
		if (!nameMatch) {
			diagnostics.push({ span, message: '`#define` expects a macro name.', severity: 'error' });
			return;
		}
		const name = nameMatch[1]!;
		const nameStart = argOffset + nameMatch[0].length - name.length;
		let rest = args.slice(nameMatch[0].length);

		// A function-like macro's `(` must follow the name with no space between.
		let params: string[] | undefined;
		if (rest.startsWith('(')) {
			const close = rest.indexOf(')');
			if (close === -1) {
				diagnostics.push({
					span,
					message: 'Unterminated parameter list in `#define`.',
					severity: 'error'
				});
				return;
			}
			const inner = rest.slice(1, close).trim();
			params = inner === '' ? [] : inner.split(',').map((p) => p.trim());
			rest = rest.slice(close + 1);
		}

		const bodyText = rest.replace(/\\\r?\n/g, '\n').trim();
		macros.set(name, {
			name,
			...(params !== undefined ? { params } : {}),
			body: lex(bodyText).tokens.filter((t) => t.kind !== T.EOF),
			nameSpan: { start: nameStart, end: nameStart + name.length },
			span,
			bodyText
		});
	}

	// ------------------------------------------------------------ macro expansion

	/**
	 * Expands the macro invocation starting at `index`, appending the result to
	 * `out`, and returns the index of the first token after the invocation.
	 */
	function expandMacroAt(
		source: readonly Token[],
		index: number,
		out: Token[],
		depth = 0,
		active: ReadonlySet<string> = new Set()
	): number {
		const nameToken = source[index]!;
		const macro = macros.get(nameToken.text);

		// A macro is not expanded inside its own expansion, matching C's rule and
		// keeping self-referential macros from looping forever.
		if (!macro || depth >= MAX_EXPANSION_DEPTH || active.has(macro.name)) {
			out.push(nameToken);
			return index + 1;
		}

		let end = index + 1;
		let bindings: Map<string, Token[]> | undefined;

		if (macro.params) {
			if (source[end]?.kind !== T.LParen) {
				// A function-like macro without a following `(` is just an identifier.
				out.push(nameToken);
				return index + 1;
			}
			const parsed = readArguments(source, end);
			if (!parsed) {
				diagnostics.push({
					span: nameToken.span,
					message: `Unterminated argument list for macro \`${macro.name}\`.`,
					severity: 'error'
				});
				out.push(nameToken);
				return index + 1;
			}
			if (parsed.args.length !== macro.params.length) {
				diagnostics.push({
					span: nameToken.span,
					message: `Macro \`${macro.name}\` expects ${macro.params.length} argument(s) but got ${parsed.args.length}.`,
					severity: 'error'
				});
				// Degrade rather than fail: leave the invocation as written so the
				// parser still sees a syntactically plausible call expression.
				out.push(nameToken);
				return index + 1;
			}
			bindings = new Map();
			macro.params.forEach((param, i) => bindings!.set(param, parsed.args[i] ?? []));
			end = parsed.end;
		}

		const nested = new Set(active);
		nested.add(macro.name);

		// Substitute parameters, then rescan the body for further macro uses.
		const substituted: Token[] = [];
		for (const bodyToken of macro.body) {
			const binding = bindings?.get(bodyToken.text);
			if (bodyToken.kind === T.Identifier && binding) substituted.push(...binding);
			else substituted.push(bodyToken);
		}

		const expanded: Token[] = [];
		for (let i = 0; i < substituted.length; ) {
			const token = substituted[i]!;
			if (token.kind === T.Identifier && macros.has(token.text) && !nested.has(token.text)) {
				i = expandMacroAt(substituted, i, expanded, depth + 1, nested);
			} else {
				expanded.push(token);
				i++;
			}
		}

		// Rewrite every produced token to point at the invocation site.
		const useSpan: Span = { start: nameToken.span.start, end: source[end - 1]!.span.end };
		for (let i = 0; i < expanded.length; i++) {
			const token = expanded[i]!;
			out.push({
				...token,
				span: useSpan,
				leading: i === 0 ? nameToken.leading : [],
				startsLine: i === 0 ? nameToken.startsLine : false,
				expandedFrom: token.expandedFrom ?? {
					macro: macro.name,
					definedAt: macro.nameSpan,
					depth
				}
			});
		}

		// An empty expansion would leave the parser with nothing at all; that is
		// legitimate for `#define EMPTY`, so emit nothing and move on.
		return end;
	}

	function readArguments(
		source: readonly Token[],
		lparen: number
	): { args: Token[][]; end: number } | undefined {
		const args: Token[][] = [];
		let current: Token[] = [];
		let depth = 0;

		for (let i = lparen; i < source.length; i++) {
			const token = source[i]!;
			if (token.kind === T.EOF) return undefined;

			if (token.kind === T.LParen) {
				depth++;
				if (depth === 1) continue;
			} else if (token.kind === T.RParen) {
				depth--;
				if (depth === 0) {
					if (current.length > 0 || args.length > 0) args.push(current);
					return { args, end: i + 1 };
				}
			} else if (token.kind === T.Comma && depth === 1) {
				args.push(current);
				current = [];
				continue;
			}
			current.push(token);
		}
		return undefined;
	}

	// ------------------------------------------------------- condition evaluation

	/**
	 * Evaluates a `#if` / `#elif` condition.
	 *
	 * Supports `defined(X)`, integer literals, the usual C operators, and macro
	 * substitution. An unresolved identifier evaluates to 0, as in C.
	 */
	function evaluateCondition(args: string, argOffset: number): boolean {
		const tokens = lex(args).tokens.filter((t) => t.kind !== T.EOF);
		let pos = 0;

		try {
			const value = parseTernary();
			if (pos < tokens.length) {
				diagnostics.push({
					span: spanOf(tokens[pos]!),
					message: 'Trailing tokens in preprocessor condition.',
					severity: 'warning'
				});
			}
			return value !== 0n;
		} catch {
			diagnostics.push({
				span: { start: argOffset, end: argOffset + args.length },
				message: 'Could not evaluate preprocessor condition; assuming false.',
				severity: 'warning'
			});
			return false;
		}

		function spanOf(token: Token): Span {
			return { start: argOffset + token.span.start, end: argOffset + token.span.end };
		}

		function peek(): Token | undefined {
			return tokens[pos];
		}

		function eat(kind: T): boolean {
			if (tokens[pos]?.kind === kind) {
				pos++;
				return true;
			}
			return false;
		}

		function parseTernary(): bigint {
			const condition = parseBinary(0);
			if (eat(T.Question)) {
				const whenTrue = parseTernary();
				if (!eat(T.Colon)) throw new Error('expected :');
				const whenFalse = parseTernary();
				return condition !== 0n ? whenTrue : whenFalse;
			}
			return condition;
		}

		function parseBinary(level: number): bigint {
			if (level >= PRECEDENCE.length) return parseUnary();
			let left = parseBinary(level + 1);
			for (;;) {
				const kind = peek()?.kind;
				if (kind === undefined || !PRECEDENCE[level]!.includes(kind)) return left;
				pos++;

				// Short-circuit so that `defined(X) && X > 2` cannot divide by zero.
				if (kind === T.OrOr) {
					const right = parseBinary(level + 1);
					left = left !== 0n || right !== 0n ? 1n : 0n;
					continue;
				}
				if (kind === T.AndAnd) {
					const right = parseBinary(level + 1);
					left = left !== 0n && right !== 0n ? 1n : 0n;
					continue;
				}

				const right = parseBinary(level + 1);
				left = apply(kind, left, right);
			}
		}

		function apply(kind: T, a: bigint, b: bigint): bigint {
			switch (kind) {
				case T.Pipe: return a | b;
				case T.Caret: return a ^ b;
				case T.Amp: return a & b;
				case T.Eq: return a === b ? 1n : 0n;
				case T.Ne: return a !== b ? 1n : 0n;
				case T.Lt: return a < b ? 1n : 0n;
				case T.Gt: return a > b ? 1n : 0n;
				case T.Le: return a <= b ? 1n : 0n;
				case T.Ge: return a >= b ? 1n : 0n;
				case T.Shl: return a << b;
				case T.Shr: return a >> b;
				case T.Plus: return a + b;
				case T.Minus: return a - b;
				case T.Star: return a * b;
				case T.Slash:
					if (b === 0n) throw new Error('division by zero');
					return a / b;
				case T.Percent:
					if (b === 0n) throw new Error('division by zero');
					return a % b;
				default: throw new Error('unexpected operator');
			}
		}

		function parseUnary(): bigint {
			if (eat(T.Bang)) return parseUnary() === 0n ? 1n : 0n;
			if (eat(T.Minus)) return -parseUnary();
			if (eat(T.Plus)) return parseUnary();
			if (eat(T.Tilde)) return ~parseUnary();
			return parsePrimary();
		}

		function parsePrimary(): bigint {
			const token = peek();
			if (!token) throw new Error('unexpected end of condition');

			if (eat(T.LParen)) {
				const value = parseTernary();
				if (!eat(T.RParen)) throw new Error('expected )');
				return value;
			}

			if (token.kind === T.Integer) {
				pos++;
				return (token.value as { value: bigint }).value;
			}

			if (token.kind === T.True) { pos++; return 1n; }
			if (token.kind === T.False) { pos++; return 0n; }

			if (token.kind === T.Identifier) {
				pos++;
				if (token.text === 'defined') {
					const parenthesised = eat(T.LParen);
					const target = peek();
					if (!target || target.kind !== T.Identifier) throw new Error('expected macro name');
					pos++;
					if (parenthesised && !eat(T.RParen)) throw new Error('expected )');
					return macros.has(target.text) ? 1n : 0n;
				}
				const macro = macros.get(token.text);
				if (macro && !macro.params) {
					const nestedValue = evaluateMacroAsNumber(macro);
					if (nestedValue !== undefined) return nestedValue;
				}
				// An identifier that is not a macro is 0, as in C.
				return 0n;
			}

			throw new Error(`unexpected token ${token.text}`);
		}
	}

	function evaluateMacroAsNumber(macro: MacroDef): bigint | undefined {
		if (macro.body.length === 1 && macro.body[0]!.kind === T.Integer) {
			return (macro.body[0]!.value as { value: bigint }).value;
		}
		return undefined;
	}
}
