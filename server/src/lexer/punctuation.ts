import { T } from './token.js';

/** Compound assignment operators; a following `=` would make `==`, which is not one. */
const COMPOUND_ASSIGN = /^(?:\|\+\||\|-\||<<|>>|[-+*/%&|^])=(?!=)/;

/**
 * Every punctuation token, longest first so the first match is the longest.
 * `>>` is one token; the parser splits it when it closes two type argument lists.
 */
const PUNCTUATION: ReadonlyArray<readonly [string, T]> = (
	[
		['...', T.DotDotDot],
		['&&&', T.Mask],
		['|+|', T.PlusSat],
		['|-|', T.MinusSat],
		['{#}', T.InvalidHeader],
		['..', T.DotDot],
		['++', T.PlusPlus],
		['+:', T.PlusColon],
		['==', T.Eq],
		['!=', T.Ne],
		['<<', T.Shl],
		['<=', T.Le],
		['>>', T.Shr],
		['>=', T.Ge],
		['&&', T.AndAnd],
		['||', T.OrOr],
		['(', T.LParen],
		[')', T.RParen],
		['{', T.LBrace],
		['}', T.RBrace],
		['[', T.LBracket],
		[']', T.RBracket],
		[';', T.Semicolon],
		[',', T.Comma],
		[':', T.Colon],
		['?', T.Question],
		['@', T.At],
		['~', T.Tilde],
		['^', T.Caret],
		['*', T.Star],
		['/', T.Slash],
		['%', T.Percent],
		['.', T.Dot],
		['+', T.Plus],
		['-', T.Minus],
		['=', T.Assign],
		['!', T.Bang],
		['<', T.Lt],
		['>', T.Gt],
		['&', T.Amp],
		['|', T.Pipe]
	] as const
).toSorted((a, b) => b[0].length - a[0].length);

/** The punctuation token at `pos`, and its length; undefined for a character P4 does not use. */
export function matchPunctuation(text: string, pos: number): readonly [T, number] | undefined {
	const compound = COMPOUND_ASSIGN.exec(text.slice(pos, pos + 5));
	if (compound) {
		return [T.CompoundAssign, compound[0].length];
	}
	const match = PUNCTUATION.find(([spelling]) => text.startsWith(spelling, pos));
	return match && [match[1], match[0].length];
}
