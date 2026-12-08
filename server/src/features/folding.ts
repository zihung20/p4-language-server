import type { FoldingRange } from 'vscode-languageserver';
import { type Analysis, type ast, type Span, type Token, walk } from '../frontend/index.js';
import { inFile, rangeOf } from './locations.js';

/** Declarations and blocks whose body can be folded. */
const FOLDABLE = new Set<ast.AnyNode['kind']>([
	'StructLikeDecl',
	'EnumDecl',
	'ExternObjectDecl',
	'ActionDecl',
	'ParserDecl',
	'ControlDecl',
	'ParserState',
	'TableDecl',
	'BlockStmt',
	'SelectExpr',
	'KeyProperty',
	'ActionsProperty',
	'EntriesProperty'
]);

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

	walk(analysis.program, (node) => {
		if (FOLDABLE.has(node.kind)) {
			add(node.span);
		}
	});

	for (const span of multiLineComments(analysis, tokens)) {
		add(span, 'comment');
	}

	for (const inactive of analysis.unit.inactiveRanges) {
		add(inactive, 'region');
	}

	return ranges;
}

/** Each block comment, and each run of line comments on consecutive lines. */
function multiLineComments(analysis: Analysis, tokens: readonly Token[]): Span[] {
	const spans: Span[] = [];
	let lineCommentRun: Span | undefined;
	for (const trivia of tokens.flatMap((token) => token.leading)) {
		if (trivia.kind === 'block-comment' || trivia.kind === 'doc-comment') {
			if (trivia.text.includes('\n')) {
				spans.push(trivia.span);
			}
		} else if (trivia.kind === 'line-comment') {
			if (lineCommentRun && isNextLine(analysis, lineCommentRun.end, trivia.span.start)) {
				lineCommentRun = { start: lineCommentRun.start, end: trivia.span.end };
				continue;
			}
			if (lineCommentRun) {
				spans.push(lineCommentRun);
			}
			lineCommentRun = { start: trivia.span.start, end: trivia.span.end };
		}
	}
	if (lineCommentRun) {
		spans.push(lineCommentRun);
	}
	return spans;
}

function isNextLine(analysis: Analysis, previousEnd: number, nextStart: number): boolean {
	const previousLine = analysis.map.unitPosition(previousEnd).line;
	const nextLine = analysis.map.unitPosition(nextStart).line;
	return nextLine === previousLine + 1;
}
