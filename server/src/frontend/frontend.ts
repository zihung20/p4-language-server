import type { FileStore } from '../files/index.js';
import { Analysis } from './analysis.js';
import { readSemantics, type CheckOptions } from './semantics/index.js';
import { readSyntax } from './syntax/index.js';
import { FileTokens, isCurrent, type UnitSpec } from './syntax/unit/index.js';
import type { Token } from './syntax/unit/lexer/token.js';

/** A unit to analyse: what to read, and how to check it. */
export interface UnitToAnalyze extends CheckOptions {
	readonly spec: UnitSpec;
}

/** The front end: turns a unit's P4 text into an `Analysis`. */
export class Frontend {
	/** Each unit's analysis, reused while `isCurrent`. */
	private readonly cache = new Map<string, Analysis>();

	private readonly fileTokens: FileTokens;

	constructor(
		private readonly files: FileStore,
		private readonly log: (message: string) => void
	) {
		this.fileTokens = new FileTokens(files);
	}

	/** The unit's analysis, rebuilt only when a file it reads has changed. */
	analyze(unit: UnitToAnalyze): Analysis {
		const key = specKey(unit.spec);
		const cached = this.cache.get(key);
		if (cached && isCurrent(cached.unit, this.files)) {
			return cached;
		}
		const analysis = this.build(unit);
		this.cache.set(key, analysis);
		return analysis;
	}

	// #region build
	private build({ spec, ...checks }: UnitToAnalyze): Analysis {
		const syntax = readSyntax(spec, this.files);
		const semantics = readSemantics(syntax, checks, this.log);
		return new Analysis(syntax, semantics);
	}
	// #endregion build

	/** `uri`'s tokens as written, before preprocessing, in the analysis's offsets. */
	tokensOf(analysis: Analysis, uri: string): readonly Token[] {
		return this.fileTokens.get(uri, analysis.map);
	}

	invalidate(): void {
		this.cache.clear();
		this.fileTokens.clear();
	}
}

function specKey(spec: UnitSpec): string {
	return JSON.stringify([
		spec.entryUri,
		Object.entries(spec.defines).sort(),
		spec.includePaths ?? [],
		spec.pack?.id ?? ''
	]);
}
