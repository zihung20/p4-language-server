import type { FoldingRange } from 'vscode-languageserver';
import type { Span, Token } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';
import { walk } from '../parser/astWalk.js';
import type { Analysis } from '../analysis/analyzer.js';
import { inFile, rangeOf } from './locations.js';

export function computeFoldingRanges(analysis: Analysis, uri: string, tokens: readonly Token[]): FoldingRange[] {
	const ranges: FoldingRange[] = [];
	const add = (span: Span, kind?: 'comment' | 'region'): void => {
		if (!inFile(analysis, uri, span)) {
			return;
		}
		const { start, end } = rangeOf(analysis, span);
		if (end.line <= start.line) {
			return;
		}
		ranges.push({
			startLine: start.line,
			endLine: end.line,
			...(kind ? { kind } : {})
		});
	};

	// Declaration bodies, from the tree.
	const visit = (node: ast.AnyNode): void => {
		switch (node.kind) {
			case 'StructLikeDecl':
			case 'EnumDecl':
			case 'ExternObjectDecl':
			case 'ActionDecl':
			case 'ParserDecl':
			case 'ControlDecl':
			case 'ParserState':
			case 'TableDecl':
			case 'BlockStmt':
			case 'SelectExpr':
			case 'KeyProperty':
			case 'ActionsProperty':
			case 'EntriesProperty':
				add(node.span);
				break;
			default:
				break;
		}
	};
	walk(analysis.program, visit);

	for (const span of multiLineComments(analysis, tokens)) {
		add(span, 'comment');
	}

	// `#if` blocks.
	for (const span of analysis.unit.inactiveRanges) {
		add(span, 'region');
	}

	return ranges;
}

/** Each block comment, and each run of line comments on consecutive lines. */
function multiLineComments(analysis: Analysis, tokens: readonly Token[]): Span[] {
	const spans: Span[] = [];
	let run: { start: number; end: number } | undefined;
	for (const trivia of tokens.flatMap((token) => token.leading)) {
		if (trivia.kind === 'block-comment' || trivia.kind === 'doc-comment') {
			if (trivia.text.includes('\n')) {
				spans.push(trivia.span);
			}
		} else if (trivia.kind === 'line-comment') {
			if (run && isNextLine(analysis, run.end, trivia.span.start)) {
				run.end = trivia.span.end;
				continue;
			}
			if (run) {
				spans.push(run);
			}
			run = { start: trivia.span.start, end: trivia.span.end };
		}
	}
	if (run) {
		spans.push(run);
	}
	return spans;
}

function isNextLine(analysis: Analysis, previousEnd: number, nextStart: number): boolean {
	const previousLine = analysis.map.unitPosition(previousEnd).line;
	const nextLine = analysis.map.unitPosition(nextStart).line;
	return nextLine === previousLine + 1;
}
