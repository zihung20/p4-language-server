import type { Position } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';

/** The position `into` characters into the first `needle` in `text`. */
export function positionOf(text: string, needle: string, into = 0): Position {
	const index = text.indexOf(needle);
	if (index < 0) {
		throw new Error(`${needle} not found`);
	}
	return TextDocument.create('', 'p4', 0, text).positionAt(index + into);
}
