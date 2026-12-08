import { countNewlines } from '../common/text.js';
import type { Span, Token } from '../lexer/token.js';
import { preprocess, type IncludeDirective, type MacroDef, type PreprocDiagnostic } from '../preproc/preprocessor.js';
import type { FileStore } from '../files/index.js';
import type { PackInfo } from './packInfo.js';
import { SourceMap, type UnitFile } from './sourceMap.js';

export interface UnitSpec {
	readonly entryUri: string;
	readonly defines: Readonly<Record<string, string>>;
	readonly pack?: PackInfo;
}

export interface ResolvedInclude extends IncludeDirective {
	readonly uri?: string;
	readonly searched: readonly string[];
}

/** One entry preprocessed into a single token stream, as the compiler reads it. */
export interface Unit {
	readonly spec: UnitSpec;
	readonly text: string;
	readonly map: SourceMap;
	readonly tokens: readonly Token[];
	readonly includes: readonly ResolvedInclude[];
	readonly macros: ReadonlyMap<string, MacroDef>;
	readonly inactiveRanges: readonly Span[];
	readonly diagnostics: readonly PreprocDiagnostic[];
	/**
	 * A token's position in the unit's token stream, by its start offset;
	 * undefined if no token starts there. Offsets are not stream order: a macro
	 * expansion sits at the use but its tokens come from the definition.
	 */
	readonly orderOf: (offset: number) => number | undefined;
	/** The text of every file read, for cache validation. */
	readonly fileTexts: ReadonlyMap<string, string>;
}

/** -D macros live below offset 0, so no file claims them. */
const DEFINES_BASE = -1_000_000;

export function buildUnit(spec: UnitSpec, store: FileStore): Unit {
	return new UnitBuilder(spec, store).build();
}

class UnitBuilder {
	private readonly files: UnitFile[] = [];
	private readonly fileTexts = new Map<string, string>();
	private readonly parts: string[] = [];
	private length = 0;
	private lineCount = 0;
	private readonly macros: Map<string, MacroDef>;
	private readonly includes: ResolvedInclude[] = [];
	private readonly seenIncludes = new Set<number>();
	private readonly inactive: Span[] = [];
	private readonly diagnostics = new Map<string, PreprocDiagnostic>();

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
		const map = new SourceMap(this.files, computeLineStarts(text));
		const order = new Map<number, number>();
		tokens.forEach((token, index) => {
			if (!order.has(token.span.start)) {
				order.set(token.span.start, index);
			}
		});
		return {
			spec: this.spec,
			text,
			map,
			tokens,
			includes: this.includes,
			macros: this.macros,
			inactiveRanges: this.inactive,
			diagnostics: [...this.diagnostics.values()],
			orderOf: (offset) => order.get(offset),
			fileTexts: this.fileTexts
		};
	}

	private preprocessFile(uri: string, chain: readonly string[]): readonly Token[] {
		const file = this.addFile(uri);
		if (!file) {
			return [];
		}
		const result = preprocess(this.fileTexts.get(uri)!, {
			base: file.base,
			macros: this.macros,
			splice: (directive) => this.splice(directive, uri, [...chain, uri])
		});
		this.inactive.push(...result.inactiveRanges);
		for (const d of result.diagnostics) {
			this.report(d);
		}
		return result.tokens;
	}

	private splice(directive: IncludeDirective, fromUri: string, chain: readonly string[]): readonly Token[] {
		const resolution = this.store.resolve(directive.target, directive.system, fromUri, this.packPaths);
		if (!this.seenIncludes.has(directive.span.start)) {
			this.seenIncludes.add(directive.span.start);
			this.includes.push({ ...directive, ...resolution });
		}
		if (!resolution.uri) {
			this.report({
				span: directive.targetSpan,
				message: `Cannot open include file \`${directive.target}\`. Add its directory to the \`p4.includePaths\` setting.`,
				severity: 'error'
			});
			return [];
		}
		if (chain.includes(resolution.uri)) {
			this.report({
				span: directive.targetSpan,
				message: `Include cycle: \`${directive.target}\` is already being included.`,
				severity: 'error'
			});
			return [];
		}
		return this.preprocessFile(resolution.uri, chain);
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
			base: this.length,
			length: text.length,
			firstLine: this.lineCount,
			isLibrary: this.store.isLibrary(uri, this.packPaths)
		};
		this.files.push(file);
		this.fileTexts.set(uri, text);
		const part = text + '\n';
		this.parts.push(part);
		this.length += part.length;
		this.lineCount += countNewlines(text) + 1;
		return file;
	}

	private report(diagnostic: PreprocDiagnostic): void {
		const key = `${diagnostic.span.start}:${diagnostic.message}`;
		if (!this.diagnostics.has(key)) {
			this.diagnostics.set(key, diagnostic);
		}
	}
}

function definesToMacros(defines: Readonly<Record<string, string>>): Map<string, MacroDef> {
	const prelude = Object.entries(defines)
		.map(([name, value]) => `#define ${name} ${value}`)
		.join('\n');
	return new Map(preprocess(prelude, { base: DEFINES_BASE }).macros);
}

function computeLineStarts(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) {
			starts.push(i + 1);
		}
	}
	return starts;
}
