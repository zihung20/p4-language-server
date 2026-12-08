import { CH } from './lexer/chars.js';
import type { Span, Token } from './lexer/token.js';
import { preprocess, type IncludeDirective, type MacroDef, type PreprocProblem } from './preproc/preprocessor.js';
import type { FileStore } from '../../../files/index.js';
import { SourceMap, type UnitFile } from './sourceMap.js';
import type { ResolvedInclude, Unit, UnitSpec } from './unit.js';

/** -D macros live below offset 0, so no file claims them. */
const DEFINES_BASE = -1_000_000;

/** The entry with each `#include` preprocessed and spliced in: the one text every later stage reads. */
export function buildUnit(spec: UnitSpec, store: FileStore): Unit {
	return new UnitBuilder(spec, store).build();
}

/** Whether building the unit again would read the same: no text changed, and each `#include` finds the same file. */
export function isCurrent(unit: Unit, store: FileStore): boolean {
	const searchPaths = searchPathsOf(unit.spec);
	const sameTexts = [...unit.fileTexts].every(([uri, text]) => store.getText(uri) === text);
	const sameIncludes = unit.includes.every(({ target, isAngled, span, uri }) => {
		const fromUri = unit.map.fileAt(span.start)?.uri ?? unit.spec.entryUri;
		return store.resolve(target, isAngled, fromUri, searchPaths).uri === uri;
	});
	return sameTexts && sameIncludes;
}

/** Folders searched for `#include`: the project's, then the pack's. */
function searchPathsOf(spec: UnitSpec): string[] {
	return [...(spec.includePaths ?? []), ...(spec.pack?.includePaths ?? [])];
}

class UnitBuilder {
	private readonly files: UnitFile[] = [];
	private readonly fileTexts = new Map<string, string>();
	private readonly parts: string[] = [];
	private textLength = 0;
	private lineCount = 0;
	private readonly macros: Map<string, MacroDef>;
	private readonly includes: ResolvedInclude[] = [];
	/** By directive offset: a file included twice is preprocessed again at the same offsets. */
	private readonly recordedIncludes = new Set<number>();
	private readonly inactiveRanges: Span[] = [];
	/** By offset and message, for the same reason. */
	private readonly problems = new Map<string, PreprocProblem>();

	private readonly packPaths: readonly string[];

	constructor(
		private readonly spec: UnitSpec,
		private readonly store: FileStore
	) {
		this.packPaths = spec.pack?.includePaths ?? [];
		this.macros = definesToMacros({ ...spec.pack?.defines, ...spec.defines });
	}

	build(): Unit {
		const tokens = this.preprocessFile(this.spec.entryUri, []);
		const text = this.parts.join('');
		const lineStarts = computeLineStarts(text);
		const map = new SourceMap(this.files, lineStarts);
		const order = indexByStartOffset(tokens);
		return {
			spec: this.spec,
			text,
			map,
			tokens,
			includes: this.includes,
			macros: this.macros,
			inactiveRanges: this.inactiveRanges,
			problems: [...this.problems.values()],
			orderOf: (offset) => order.get(offset),
			fileTexts: this.fileTexts
		};
	}

	/** `includers` are the files whose `#include` led here, to catch include cycles. */
	private preprocessFile(uri: string, includers: readonly string[]): readonly Token[] {
		const file = this.addFile(uri);
		const text = this.fileTexts.get(uri);
		if (!file || text === undefined) {
			return [];
		}
		const includersOfIncluded = [...includers, uri];
		const result = preprocess(text, {
			base: file.base,
			macros: this.macros,
			splice: (directive) => this.preprocessInclude(directive, uri, includersOfIncluded)
		});
		this.inactiveRanges.push(...result.inactiveRanges);
		for (const problem of result.problems) {
			this.report(problem);
		}
		return result.tokens;
	}

	private preprocessInclude(
		directive: IncludeDirective,
		fromUri: string,
		includers: readonly string[]
	): readonly Token[] {
		const searchPaths = searchPathsOf(this.spec);
		const resolution = this.store.resolve(directive.target, directive.isAngled, fromUri, searchPaths);
		if (!this.recordedIncludes.has(directive.span.start)) {
			this.recordedIncludes.add(directive.span.start);
			this.includes.push({ ...directive, ...resolution });
		}
		if (!resolution.uri) {
			this.report({
				span: directive.targetSpan,
				message: `Cannot open include file \`${directive.target}\`. Add its directory to \`includePaths\` in p4project.json.`,
				severity: 'error'
			});
			return [];
		}
		if (includers.includes(resolution.uri)) {
			this.report({
				span: directive.targetSpan,
				message: `Include cycle: \`${directive.target}\` is already being included.`,
				severity: 'error'
			});
			return [];
		}
		return this.preprocessFile(resolution.uri, includers);
	}

	/** Places a file in the unit text once; a second include reuses its offsets. */
	private addFile(uri: string): UnitFile | undefined {
		const existing = this.files.find((f) => f.uri === uri);
		if (existing) {
			return existing;
		}
		const text = this.store.getText(uri);
		if (text === undefined) {
			return undefined;
		}
		const file: UnitFile = {
			uri,
			base: this.textLength,
			length: text.length,
			firstLine: this.lineCount,
			isLibrary: this.store.isLibrary(uri, this.packPaths)
		};
		this.files.push(file);
		this.fileTexts.set(uri, text);
		const part = text + '\n';
		this.parts.push(part);
		this.textLength += part.length;
		this.lineCount += text.split('\n').length;
		return file;
	}

	private report(problem: PreprocProblem): void {
		const key = `${problem.span.start}:${problem.message}`;
		if (!this.problems.has(key)) {
			this.problems.set(key, problem);
		}
	}
}

function definesToMacros(defines: Readonly<Record<string, string>>): Map<string, MacroDef> {
	const prelude = Object.entries(defines)
		.map(([name, value]) => `#define ${name} ${value}`)
		.join('\n');
	return new Map(preprocess(prelude, { base: DEFINES_BASE }).macros);
}

/** The first token at each start offset: a macro expansion gives all its tokens the same one. */
function indexByStartOffset(tokens: readonly Token[]): Map<number, number> {
	const order = new Map<number, number>();
	tokens.forEach((token, index) => {
		if (!order.has(token.span.start)) {
			order.set(token.span.start, index);
		}
	});
	return order;
}

function computeLineStarts(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === CH.newline) {
			starts.push(i + 1);
		}
	}
	return starts;
}
