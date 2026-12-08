import { MarkupKind, type ParameterInformation, type SignatureHelp, type SignatureInformation } from 'vscode-languageserver';
import { T, type Token } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';
import type { Analysis } from '../analysis/analyzer.js';
import { referenceAt } from '../analysis/locate.js';
import { typeLabel } from '../analysis/render.js';
import type { Sym } from '../analysis/model.js';
import { curatedDoc } from '../knowledge/builtinDocs.js';
import type { Cursor } from './cursor.js';

/**
 * Shows the parameter list while an argument is being typed.
 *
 * P4 action and extern parameters carry directions, and getting `out` versus
 * `in` wrong is a compile error with an unhelpful message, so the direction is
 * shown alongside each parameter rather than only its type.
 */
export function computeSignatureHelp({ analysis, tokens, offset }: Cursor): SignatureHelp | undefined {
	const call = findEnclosingCall(tokens, offset);
	if (!call) {
		return undefined;
	}

	const symbol = calleeSymbol(analysis, call.calleeEnd);
	if (!symbol?.params) {
		return undefined;
	}

	const parameters: ParameterInformation[] = symbol.params.map((param) => ({
		label: renderParameter(param),
		...(paramDocumentation(param) ? { documentation: paramDocumentation(param)! } : {})
	}));

	const label = `${symbol.name}(${parameters.map((p) => p.label).join(', ')})`;

	const documentation = (() => {
		const parts: string[] = [];
		if (symbol.doc) {
			parts.push(symbol.doc);
		}
		const curated = curatedDoc(analysis, symbol.name, symbol.owner?.name);
		if (curated) {
			parts.push(curated.summary);
			if (curated.note) {
				parts.push(curated.note);
			}
		}
		return parts.length > 0 ? { kind: MarkupKind.Markdown, value: parts.join('\n\n') } : undefined;
	})();

	const signature: SignatureInformation = {
		label,
		parameters,
		...(documentation ? { documentation } : {})
	};

	return {
		signatures: [signature],
		activeSignature: 0,
		activeParameter: Math.min(call.argumentIndex, Math.max(0, parameters.length - 1))
	};
}

function renderParameter(param: ast.Parameter): string {
	const direction = param.direction === 'none' ? '' : `${param.direction} `;
	return `${direction}${typeLabel(param.type)} ${param.name.text}`;
}

const DIRECTION_NOTES: Record<Exclude<ast.Parameter['direction'], 'none'>, string> = {
	in: 'Read-only: the callee cannot change it.',
	out: 'Write-only: its value on entry is undefined, and the callee must assign it.',
	inout: 'Read and written: changes are visible to the caller.'
};

function paramDocumentation(param: ast.Parameter) {
	if (param.direction === 'none') {
		return undefined;
	}
	return { kind: MarkupKind.Markdown, value: DIRECTION_NOTES[param.direction] };
}

interface EnclosingCall {
	/** Offset just past the callee, where its name reference ends. */
	readonly calleeEnd: number;
	/** Zero-based index of the argument the cursor is in. */
	readonly argumentIndex: number;
}

/**
 * Walks backwards to the unclosed `(` the cursor sits inside, counting the
 * commas at that nesting level.
 */
function findEnclosingCall(tokens: readonly Token[], offset: number): EnclosingCall | undefined {
	let depth = 0;
	let commas = 0;

	for (let i = tokens.length - 1; i >= 0; i--) {
		const token = tokens[i]!;
		if (token.span.start >= offset) {
			continue;
		}

		switch (token.kind) {
			case T.RParen:
			case T.RBracket:
				depth++;
				break;

			case T.LBracket:
				if (depth === 0) {
					return undefined;
				}
				depth--;
				break;

			case T.LParen: {
				if (depth > 0) {
					depth--;
					break;
				}
				const callee = tokens[i - 1];
				if (!callee) {
					return undefined;
				}
				// A `(` not preceded by a name is a grouping paren or a cast.
				if (callee.kind !== T.Identifier && callee.kind !== T.Apply) {
					return undefined;
				}
				return { calleeEnd: callee.span.end, argumentIndex: commas };
			}

			case T.Comma:
				if (depth === 0) {
					commas++;
				}
				break;

			case T.Semicolon:
			case T.LBrace:
			case T.RBrace:
				return undefined;

			default:
				break;
		}
	}

	return undefined;
}

function calleeSymbol(analysis: Analysis, calleeEnd: number): Sym | undefined {
	// Ask for the reference just inside the callee name.
	const reference = referenceAt(analysis, Math.max(0, calleeEnd - 1));
	const symbol = reference?.symbol;
	if (!symbol) {
		return undefined;
	}
	if (symbol.params) {
		return symbol;
	}

	// An instance of an extern: the call is really its constructor.
	if (symbol.type?.kind === 'named') {
		const target = symbol.type.symbol;
		if (target.params) {
			return target;
		}
	}
	return undefined;
}
