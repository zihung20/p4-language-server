import { DocumentHighlightKind, type DocumentHighlight } from 'vscode-languageserver';
import { referenceAt } from '../analysis/locate.js';
import { inFile, rangeOf } from './locations.js';
import type { Cursor } from './cursor.js';

export function computeDocumentHighlights({ analysis, uri, offset }: Cursor): DocumentHighlight[] {
	const target = referenceAt(analysis, offset)?.symbol;
	if (!target) {
		return [];
	}

	return analysis.bound.references
		.filter((reference) => reference.symbol === target && inFile(analysis, uri, reference.span))
		.map((reference) => ({
			range: rangeOf(analysis, reference.span),
			kind: isWrite(reference.role) ? DocumentHighlightKind.Write : DocumentHighlightKind.Read
		}));
}

function isWrite(role: string): boolean {
	return role === 'declaration' || role === 'write';
}
