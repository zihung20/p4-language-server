/** Character codes the lexer compares against, as `text.charCodeAt` returns them. */
export const CH = {
	tab: 9,
	newline: 10,
	carriageReturn: 13,
	space: 32,
	quote: 34,
	hash: 35,
	star: 42,
	plus: 43,
	minus: 45,
	slash: 47,
	zero: 48,
	one: 49,
	seven: 55,
	nine: 57,
	upperA: 65,
	upperF: 70,
	upperZ: 90,
	backslash: 92,
	underscore: 95,
	lowerA: 97,
	lowerF: 102,
	lowerS: 115,
	lowerW: 119,
	lowerZ: 122
} as const;

export function isDigit(c: number): boolean {
	return c >= CH.zero && c <= CH.nine;
}

export function isIdentStart(c: number): boolean {
	return (c >= CH.lowerA && c <= CH.lowerZ) || (c >= CH.upperA && c <= CH.upperZ) || c === CH.underscore;
}

export function isIdentPart(c: number): boolean {
	return isIdentStart(c) || isDigit(c);
}

/** Space, tab, newline, carriage return, vertical tab, form feed. */
export function isSpace(c: number): boolean {
	return c === CH.space || (c >= CH.tab && c <= CH.carriageReturn);
}

export const RADIX = { binary: 2, octal: 8, decimal: 10, hex: 16 } as const;

export function isRadixDigit(c: number, radix: number): boolean {
	if (radix === RADIX.hex) {
		return isDigit(c) || (c >= CH.lowerA && c <= CH.lowerF) || (c >= CH.upperA && c <= CH.upperF);
	}
	if (radix === RADIX.octal) {
		return c >= CH.zero && c <= CH.seven;
	}
	if (radix === RADIX.binary) {
		return c === CH.zero || c === CH.one;
	}
	return isDigit(c);
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '0': '\0' };

/** The character a backslash escape stands for; unknown escapes stand for themselves. */
export function unescape(ch: string): string {
	return ESCAPES[ch] ?? ch;
}
