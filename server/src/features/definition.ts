import type { Location } from 'vscode-languageserver';
import { includeAt, referenceAt } from '../analysis/locate.js';
import { FILE_START, isDefined, locationOf } from './locations.js';
import { tokenAt, type Cursor } from './cursor.js';

export function computeDefinition({ analysis, offset, tokens }: Cursor): Location[] {
	const include = includeAt(analysis, offset);
	if (include?.uri) {
		return [{ uri: include.uri, range: FILE_START }];
	}

	const reference = referenceAt(analysis, offset);
	if (reference?.symbol) {
		return [locationOf(analysis, reference.symbol.nameSpan)].filter(isDefined);
	}

	const token = tokenAt(tokens, offset);
	if (token?.expandedFrom) {
		return [locationOf(analysis, token.expandedFrom.definedAt)].filter(isDefined);
	}

	return [];
}
