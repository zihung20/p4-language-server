import type { Range } from 'vscode-languageserver';
import type { Analysis } from '../frontend/index.js';
import { inFile, rangeOf } from './locations.js';

/**
 * The parts of `uri` an `#if` switches off. The client dims them, as C and C++
 * editors do; a semantic token could only recolour them.
 */
export function computeInactiveRanges(analysis: Analysis, uri: string): Range[] {
	return analysis.unit.inactiveRanges
		.filter((span) => span.end > span.start && inFile(analysis, uri, span))
		.map((span) => rangeOf(analysis, span));
}
