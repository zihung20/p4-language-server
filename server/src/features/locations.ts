import type { Location, Range } from 'vscode-languageserver';
import type { Span } from '../lexer/token.js';
import type { Analysis } from '../analysis/analyzer.js';

/** The start of a file: where go-to-definition on an `#include` lands. */
export const FILE_START: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

/** The file-local range of a unit span. */
export function rangeOf(analysis: Analysis, span: Span): Range {
	return analysis.map.toLocation(span)?.range ?? FILE_START;
}

export function locationOf(analysis: Analysis, span: Span): Location | undefined {
	return analysis.map.toLocation(span);
}

export function inFile(analysis: Analysis, uri: string, span: Span): boolean {
	return analysis.map.contains(uri, span.start);
}

export function isDefined<T>(value: T | undefined): value is T {
	return value !== undefined;
}
