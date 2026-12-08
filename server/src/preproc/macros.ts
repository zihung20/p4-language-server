import { T, type Span, type Token } from '../lexer/token.js';
import type { MacroDef, PreprocDiagnostic } from './types.js';

const MAX_EXPANSION_DEPTH = 32;

/**
 * Expands macro uses. Every token an expansion produces takes the span of the
 * invocation, and records the macro in `expandedFrom` for hover.
 */
export class MacroExpander {
	constructor(
		private readonly macros: ReadonlyMap<string, MacroDef>,
		private readonly report: (diagnostic: PreprocDiagnostic) => void
	) {}

	isMacro(token: Token): boolean {
		return token.kind === T.Identifier && this.macros.has(token.text);
	}

	/**
	 * Expands the use at `source[index]` into `out` and returns the index after
	 * it. A macro is not expanded inside its own expansion, as in C, which keeps
	 * self-referential macros from looping.
	 */
	expandAt(source: readonly Token[], index: number, out: Token[], depth = 0, active: ReadonlySet<string> = new Set()): number {
		const nameToken = source[index]!;
		const macro = this.macros.get(nameToken.text);
		if (!macro || depth >= MAX_EXPANSION_DEPTH || active.has(macro.name)) {
			out.push(nameToken);
			return index + 1;
		}
		const call = macro.params ? this.bindArguments(macro, source, index) : { bindings: undefined, end: index + 1 };
		if (!call) {
			// Left as written, so the parser still sees a plausible call.
			out.push(nameToken);
			return index + 1;
		}
		const expanded = this.rescan(substitute(macro.body, call.bindings), depth, new Set([...active, macro.name]));
		const useSpan: Span = { start: nameToken.span.start, end: source[call.end - 1]!.span.end };
		expanded.forEach((token, i) => out.push(relocate(token, i === 0 ? nameToken : undefined, useSpan, macro, depth)));
		return call.end;
	}

	private rescan(tokens: readonly Token[], depth: number, active: ReadonlySet<string>): Token[] {
		const expanded: Token[] = [];
		for (let i = 0; i < tokens.length;) {
			const token = tokens[i]!;
			if (this.isMacro(token) && !active.has(token.text)) {
				i = this.expandAt(tokens, i, expanded, depth + 1, active);
			} else {
				expanded.push(token);
				i++;
			}
		}
		return expanded;
	}

	/** Arguments of a function-like macro use, or undefined when the use is left unexpanded. */
	private bindArguments(
		macro: MacroDef,
		source: readonly Token[],
		index: number
	): { bindings: Map<string, Token[]>; end: number } | undefined {
		const params = macro.params ?? [];
		const nameToken = source[index]!;
		// A function-like macro without a following `(` is just an identifier.
		if (source[index + 1]?.kind !== T.LParen) {
			return undefined;
		}
		const parsed = readArguments(source, index + 1);
		if (!parsed) {
			return this.rejectUse(nameToken, `Unterminated argument list for macro \`${macro.name}\`.`);
		}
		if (parsed.args.length !== params.length) {
			return this.rejectUse(nameToken, `Macro \`${macro.name}\` expects ${params.length} argument(s) but got ${parsed.args.length}.`);
		}
		return { bindings: new Map(params.map((param, i) => [param, parsed.args[i] ?? []])), end: parsed.end };
	}

	/** Reports a macro use that cannot be expanded; it is then left as written. */
	private rejectUse(nameToken: Token, message: string): undefined {
		this.report({ span: nameToken.span, message, severity: 'error' });
		return undefined;
	}
}

function substitute(body: readonly Token[], bindings: ReadonlyMap<string, Token[]> | undefined): Token[] {
	return body.flatMap((token) => (token.kind === T.Identifier && bindings?.get(token.text)) || [token]);
}

function relocate(token: Token, first: Token | undefined, span: Span, macro: MacroDef, depth: number): Token {
	return {
		...token,
		span,
		leading: first?.leading ?? [],
		startsLine: first?.startsLine ?? false,
		expandedFrom: token.expandedFrom ?? { macro: macro.name, definedAt: macro.nameSpan, depth }
	};
}

/** The comma-separated arguments from the `(` at `lparen` to its matching `)`. */
function readArguments(source: readonly Token[], lparen: number): { args: Token[][]; end: number } | undefined {
	const args: Token[][] = [];
	let current: Token[] = [];
	let depth = 0;
	for (let i = lparen; i < source.length; i++) {
		const token = source[i]!;
		if (token.kind === T.EOF) {
			return undefined;
		}
		if (token.kind === T.LParen && ++depth === 1) {
			continue;
		}
		if (token.kind === T.RParen && --depth === 0) {
			if (current.length > 0 || args.length > 0) {
				args.push(current);
			}
			return { args, end: i + 1 };
		}
		if (token.kind === T.Comma && depth === 1) {
			args.push(current);
			current = [];
			continue;
		}
		current.push(token);
	}
	return undefined;
}
