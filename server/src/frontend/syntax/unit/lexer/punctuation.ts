import { PUNCTUATION, T } from './token.js';

/** Compound assignment operators; a following `=` would make `==`, which is not one. */
const COMPOUND_ASSIGN = /(?:\|\+\||\|-\||<<|>>|[-+*/%&|^])=(?!=)/y;

/**
 * Longest first, so the first match is the longest. `>>` is one token; the
 * parser splits it when it closes two type argument lists.
 */
const LONGEST_FIRST = [...PUNCTUATION].toSorted((a, b) => b[0].length - a[0].length);

/** The punctuation token at `pos`, and its length; undefined for a character P4 does not use. */
export function matchPunctuation(text: string, pos: number): readonly [T, number] | undefined {
	COMPOUND_ASSIGN.lastIndex = pos;
	const compound = COMPOUND_ASSIGN.exec(text);
	if (compound) {
		return [T.CompoundAssign, compound[0].length];
	}
	const match = LONGEST_FIRST.find(([spelling]) => text.startsWith(spelling, pos));
	return match && [match[1], match[0].length];
}
