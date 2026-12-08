import {
	MarkupKind,
	type ParameterInformation,
	type SignatureHelp,
	type SignatureInformation
} from 'vscode-languageserver';
import { type Analysis, type ast, type Sym, typeLabel } from '../frontend/index.js';
import { DIRECTION_DOCS, symbolDocParts } from './knowledge/builtinDocs.js';
import { enclosingCall, type Cursor } from './cursor.js';

/** The parameter list while an argument is typed, with directions: a wrong `in`/`out` gives a poor p4c error. */
export function computeSignatureHelp({ analysis, tokens, offset }: Cursor): SignatureHelp | undefined {
	const call = enclosingCall(tokens, offset);
	if (!call) {
		return undefined;
	}

	const symbol = calleeSymbol(analysis, call.callee.span.end);
	if (!symbol?.params) {
		return undefined;
	}

	const parameters = symbol.params.map(parameterInformation);
	const label = `${symbol.name}(${parameters.map((p) => p.label).join(', ')})`;

	const prose = symbolDocParts(analysis, symbol);
	const documentation = prose.length > 0 ? { kind: MarkupKind.Markdown, value: prose.join('\n\n') } : undefined;

	const signature: SignatureInformation = {
		label,
		parameters,
		...(documentation ? { documentation } : {})
	};

	// Extra arguments keep the last parameter highlighted.
	const lastParameter = Math.max(0, parameters.length - 1);
	return {
		signatures: [signature],
		activeSignature: 0,
		activeParameter: Math.min(call.argumentIndex, lastParameter)
	};
}

function parameterInformation(param: ast.Parameter): ParameterInformation {
	const label = renderParameter(param);
	if (param.direction === 'none') {
		return { label };
	}
	return { label, documentation: { kind: MarkupKind.Markdown, value: DIRECTION_DOCS[param.direction] } };
}

function renderParameter(param: ast.Parameter): string {
	const direction = param.direction === 'none' ? '' : `${param.direction} `;
	return `${direction}${typeLabel(param.type)} ${param.name.text}`;
}

function calleeSymbol(analysis: Analysis, calleeEnd: number): Sym | undefined {
	// `calleeEnd` is one past the name; a reference is found by an offset inside it.
	const reference = analysis.referenceAt(Math.max(0, calleeEnd - 1));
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
