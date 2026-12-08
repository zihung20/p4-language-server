import type { Location } from 'vscode-languageserver';
import { FILE_START, isDefined, locationOf } from './locations.js';
import type { Cursor } from './cursor.js';

/** Where the name, `#include` or macro at the cursor is declared. */
export function computeDefinition({ analysis, offset }: Cursor): Location[] {
	const include = analysis.includeAt(offset);
	if (include?.uri) {
		return [{ uri: include.uri, range: FILE_START }];
	}

	const reference = analysis.referenceAt(offset);
	if (reference?.symbol) {
		return [locationOf(analysis, reference.symbol.nameSpan)].filter(isDefined);
	}

	const macroUse = analysis.macroUseAt(offset);
	if (macroUse) {
		return [locationOf(analysis, macroUse.expansion.definedAt)].filter(isDefined);
	}

	return [];
}
