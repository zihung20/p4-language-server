import type { Location } from 'vscode-languageserver';
import type { Analysis } from '../analysis/analyzer.js';
import { linkSymbol } from '../crossUnit/index.js';
import { isDefined, locationOf } from './locations.js';
import type { Cursor } from './cursor.js';

/** References in every unit given, so a shared file's uses under all targets are found. */
export function computeReferences(
	units: readonly Analysis[],
	{ analysis: origin, offset }: Cursor,
	includeDeclaration: boolean
): Location[] {
	const linked = linkSymbol(units, origin, offset);
	if (!linked) {
		return [];
	}
	return linked.occurrences
		.filter(({ reference }) => includeDeclaration || reference.role !== 'declaration')
		.map(({ analysis, reference }) => locationOf(analysis, reference.span))
		.filter(isDefined);
}
