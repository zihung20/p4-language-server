import type { Span } from '../lexer/token.js';
import type { Analysis } from '../analysis/analyzer.js';
import { referenceAt } from '../analysis/locate.js';
import type { Reference, Sym } from '../analysis/model.js';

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
 * Finds every declaration and use of the symbol at `offset`, across units.
 *
 * Each unit has its own symbol objects, so symbols are matched by the file
 * position of their declaration. A use shared by several units can resolve to
 * a different declaration in each (one `resources.p4` per target); those
 * declarations are linked, and their uses collected, until nothing new appears.
 */
export function linkSymbol(units: readonly Analysis[], origin: Analysis, offset: number): LinkedSymbol | undefined {
	const start = referenceAt(origin, offset)?.symbol;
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
		for (const reference of analysis.bound.references) {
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
	private readonly declKeys: Set<string>;

	constructor(startDeclaration: string) {
		this.declKeys = new Set([startDeclaration]);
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
		const declKey = positionKey(analysis, reference.symbol.nameSpan);
		const knownDecl = this.declKeys.has(declKey);
		const knownUse = this.occurrences.has(useKey);
		if (!knownDecl && !knownUse) {
			return false;
		}
		this.declKeys.add(declKey);
		if (!knownUse) {
			this.occurrences.set(useKey, { analysis, reference });
		}
		if (!this.declarations.has(declKey)) {
			this.declarations.set(declKey, { analysis, symbol: reference.symbol });
		}
		return !knownDecl || !knownUse;
	}
}

/** A position that is the same in every unit: file plus file-local offset. */
function positionKey(analysis: Analysis, span: Span): string {
	const file = analysis.map.fileAt(span.start);
	return file ? `${file.uri}:${span.start - file.base}` : `?:${span.start}`;
}
