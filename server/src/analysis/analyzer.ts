import type { Problem } from '../common/problem.js';
import { parse, type ParseError } from '../parser/parser.js';
import type * as ast from '../parser/ast/index.js';
import { bind, collectDocComments, type BoundUnit } from './bind/index.js';
import type { FileStore } from '../files/index.js';
import { buildUnit, type SourceMap, type Unit, type UnitSpec } from '../unit/index.js';

export type { ResolvedInclude } from '../unit/index.js';

/**
 * A unit after parsing and binding. Offsets are in the unit's text, which holds
 * every file it reads; `map` turns them into (file, position).
 */
export interface Analysis {
	/** The unit's entry file; not necessarily the file a request is about. */
	readonly entryUri: string;
	readonly unit: Unit;
	/** Same as `unit.map`, the one thing nearly every feature needs. */
	readonly map: SourceMap;
	readonly program: ast.Program;
	readonly bound: BoundUnit;
	readonly parseErrors: readonly ParseError[];
	/** Preprocessor, syntax and name/type problems, in unit offsets. */
	readonly problems: readonly Problem[];
}

/** Stage 1 of a unit's analysis: its tokens into a syntax tree. */
export function parseUnit(unit: Unit): { program: ast.Program; errors: readonly ParseError[] } {
	const parsed = parse(unit.tokens);
	// Token order is not offset order across files, so the root covers the whole unit text.
	return { program: { ...parsed.program, span: { start: 0, end: unit.text.length } }, errors: parsed.errors };
}

/** Stage 2: names, scopes and types over the tree. */
export function bindUnit(unit: Unit, program: ast.Program): BoundUnit {
	return bind({
		program,
		docComments: collectDocComments(unit.tokens),
		originOf: (offset) => {
			const file = unit.map.fileAt(offset);
			return { uri: file?.uri ?? unit.spec.entryUri, isLibrary: file?.isLibrary ?? false };
		},
		orderOf: unit.orderOf
	});
}

function analyzeUnit(unit: Unit): Analysis {
	const { program, errors } = parseUnit(unit);
	const bound = bindUnit(unit, program);
	const problems: Problem[] = [
		...unit.diagnostics.map((d) => ({ ...d, code: 'preprocessor' })),
		...errors.map((e) => ({ ...e, severity: 'error' as const, code: 'syntax' })),
		...bound.diagnostics
	];
	return { entryUri: unit.spec.entryUri, unit, map: unit.map, program, bound, parseErrors: errors, problems };
}

/** Caches analyses per unit, valid while every file the unit read is unchanged. */
export class Analyzer {
	private readonly cache = new Map<string, Analysis>();

	constructor(readonly files: FileStore) {}

	invalidate(): void {
		this.cache.clear();
	}

	analyzeSpec(spec: UnitSpec): Analysis {
		const key = specKey(spec);
		const cached = this.cache.get(key);
		if (cached && this.isCurrent(cached.unit)) {
			return cached;
		}
		const analysis = analyzeUnit(buildUnit(spec, this.files));
		this.cache.set(key, analysis);
		return analysis;
	}

	private isCurrent(unit: Unit): boolean {
		for (const [uri, text] of unit.fileTexts) {
			if (this.files.getText(uri) !== text) {
				return false;
			}
		}
		return true;
	}
}

function specKey(spec: UnitSpec): string {
	return JSON.stringify([spec.entryUri, Object.entries(spec.defines).sort(), spec.pack?.id ?? '']);
}
