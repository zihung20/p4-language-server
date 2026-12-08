import { T, type Span, type Token } from '../lexer/token.js';
import type { MacroDef, ReportProblem } from './types.js';

const MAX_EXPANSION_DEPTH = 32;

/** A macro use matched to its definition: arguments by parameter name, and the index after the use. */
interface MacroCall {
	readonly bindings?: ReadonlyMap<string, Token[]>;
	readonly end: number;
}

/** A function-like macro use's arguments, and the index after its `)`. */
interface ArgumentList {
	readonly args: Token[][];
	readonly end: number;
}

/**
 * Expands macro uses. Every token an expansion produces takes the span of the
 * invocation, and records the macro in `expandedFrom` for hover.
 */
export class MacroExpander {
	constructor(
		private readonly macros: ReadonlyMap<string, MacroDef>,
		private readonly report: ReportProblem
	) {}

	isMacro(token: Token): boolean {
		return token.kind === T.Identifier && this.macros.has(token.text);
	}

	/**
	 * Expands the use at `source[index]` into `output` and returns the index
	 * after it. A macro is not expanded inside its own expansion, as in C, which
	 * keeps self-referential macros from looping.
	 */
	expandAt(
		source: readonly Token[],
		index: number,
		output: Token[],
		depth = 0,
		expanding: ReadonlySet<string> = new Set()
	): number {
		const nameToken = source[index]!;
		const macro = this.macros.get(nameToken.text);
		if (!macro || depth >= MAX_EXPANSION_DEPTH || expanding.has(macro.name)) {
			output.push(nameToken);
			return index + 1;
		}
		const call: MacroCall | undefined = macro.params
			? this.bindArguments(macro, source, index)
			: { end: index + 1 };
		if (!call) {
			// Left as written, so the parser still sees a plausible call.
			output.push(nameToken);
			return index + 1;
		}
		const substituted = substitute(macro.body, call.bindings);
		const expandingInside = new Set([...expanding, macro.name]);
		const expanded = this.rescan(substituted, depth, expandingInside);
		const useSpan: Span = { start: nameToken.span.start, end: source[call.end - 1]!.span.end };
		expanded.forEach((token, i) => {
			const triviaFrom = i === 0 ? nameToken : undefined;
			output.push(relocate(token, triviaFrom, useSpan, macro, depth));
		});
		return call.end;
	}

	/** Expands the macro uses a substituted body still holds. */
	private rescan(tokens: readonly Token[], depth: number, expanding: ReadonlySet<string>): Token[] {
		const expanded: Token[] = [];
		for (let i = 0; i < tokens.length;) {
			const token = tokens[i]!;
			if (this.isMacro(token) && !expanding.has(token.text)) {
				i = this.expandAt(tokens, i, expanded, depth + 1, expanding);
			} else {
				expanded.push(token);
				i++;
			}
		}
		return expanded;
	}

	/** Arguments of a function-like macro use, or undefined when the use is left unexpanded. */
	private bindArguments(macro: MacroDef, source: readonly Token[], index: number): MacroCall | undefined {
		const params = macro.params ?? [];
		const nameToken = source[index]!;
		// A function-like macro without a following `(` is just an identifier.
		if (source[index + 1]?.kind !== T.LParen) {
			return undefined;
		}
		const argumentList = readArguments(source, index + 1);
		if (!argumentList) {
			return this.rejectUse(nameToken, `Unterminated argument list for macro \`${macro.name}\`.`);
		}
		// C reads `()` as one empty argument when the macro takes one.
		const args = argumentList.args.length === 0 && params.length === 1 ? [[]] : argumentList.args;
		if (args.length !== params.length) {
			return this.rejectUse(
				nameToken,
				`Macro \`${macro.name}\` expects ${params.length} argument(s) but got ${args.length}.`
			);
		}
		const bindings = new Map(params.map((param, i) => [param, args[i] ?? []]));
		return { bindings, end: argumentList.end };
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

/** Moves an expanded token to the use; only the first token keeps the use's leading trivia. */
function relocate(token: Token, triviaFrom: Token | undefined, span: Span, macro: MacroDef, depth: number): Token {
	return {
		...token,
		span,
		leading: triviaFrom?.leading ?? [],
		startsLine: triviaFrom?.startsLine ?? false,
		expandedFrom: token.expandedFrom ?? { macro: macro.name, definedAt: macro.nameSpan, depth }
	};
}

/** The comma-separated arguments from the `(` at `lparen` to its matching `)`. */
function readArguments(source: readonly Token[], lparen: number): ArgumentList | undefined {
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
