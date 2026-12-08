import type { Analysis, Reference, Span, Sym } from '../../frontend/index.js';

interface Occurrence {
	readonly analysis: Analysis;
	readonly reference: Reference;
}

export interface Declaration {
	readonly analysis: Analysis;
	readonly symbol: Sym;
}

export interface LinkedSymbol {
	readonly declarations: readonly Declaration[];
	/** One occurrence per source position, across every unit. */
	readonly occurrences: readonly Occurrence[];
}

/**
 * Every declaration and use of the symbol at `offset`, across units. Units have their own
 * symbols, so they match by declaration position, following each target's declaration.
 */
export function linkSymbol(units: readonly Analysis[], origin: Analysis, offset: number): LinkedSymbol | undefined {
	const start = origin.referenceAt(offset)?.symbol;
	if (!start) {
		return undefined;
	}
	const linker = new Linker(positionKey(origin, start.nameSpan));
	// Each pass may link a new declaration, whose uses the next pass then finds.
	let learned = true;
	while (learned) {
		learned = absorbEveryReference(linker, units);
	}
	return { declarations: [...linker.declarations.values()], occurrences: [...linker.occurrences.values()] };
}

/** Offers every reference of every unit to the linker; true when it learned something new. */
function absorbEveryReference(linker: Linker, units: readonly Analysis[]): boolean {
	let learned = false;
	for (const analysis of units) {
		for (const reference of analysis.names.references) {
			if (linker.absorb(analysis, reference)) {
				learned = true;
			}
		}
	}
	return learned;
}

/** What is known so far about one symbol, keyed by file position. */
class Linker {
	readonly declarations = new Map<string, Declaration>();
	readonly occurrences = new Map<string, Occurrence>();
	private readonly declarationKeys: Set<string>;

	constructor(startDeclaration: string) {
		this.declarationKeys = new Set([startDeclaration]);
	}

	/**
	 * Takes in `reference` if it uses a known declaration or sits at a known use
	 * position; whichever of the two was new is learned. True if anything was.
	 */
	absorb(analysis: Analysis, reference: Reference): boolean {
		if (!reference.symbol) {
			return false;
		}
		const useKey = positionKey(analysis, reference.span);
		const declarationKey = positionKey(analysis, reference.symbol.nameSpan);
		const knownDeclaration = this.declarationKeys.has(declarationKey);
		const knownUse = this.occurrences.has(useKey);
		if (!knownDeclaration && !knownUse) {
			return false;
		}
		this.declarationKeys.add(declarationKey);
		if (!knownUse) {
			this.occurrences.set(useKey, { analysis, reference });
		}
		if (!this.declarations.has(declarationKey)) {
			this.declarations.set(declarationKey, { analysis, symbol: reference.symbol });
		}
		return !knownDeclaration || !knownUse;
	}
}

/** A position that is the same in every unit: file plus file-local offset. */
function positionKey(analysis: Analysis, span: Span): string {
	const file = analysis.map.fileAt(span.start);
	return file ? `${file.uri}:${span.start - file.base}` : `?:${span.start}`;
}
