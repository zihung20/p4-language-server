import * as path from 'node:path';
import { lex } from '../lexer/lexer.js';
import type { Token } from '../lexer/token.js';
import { shiftTokens } from '../preproc/preprocessor.js';
import { Analyzer, type Analysis } from '../analysis/analyzer.js';
import { PackRegistry } from '../packs/index.js';
import { BUILTIN_PACK_RULES } from '../rules/index.js';
import { Projects, type FileContext, type Target } from '../project/index.js';
import { FileStore, uriToPath } from '../files/index.js';
import type { PackInfo, UnitSpec } from '../unit/index.js';
import { DEFAULT_SETTINGS, needsReload, type Settings } from './settings.js';
import type { Cursor } from '../features/cursor.js';

export interface SessionOptions {
	readonly roots: readonly string[];
	readonly bundledIncludePath?: string;
	/** Pack folders in priority order, lowest first. */
	readonly packFolders: readonly string[];
	readonly trusted: boolean;
	readonly log: (message: string) => void;
}

/** A position resolved to its unit: what every position feature needs, plus which target it came from. */
export interface Located extends Cursor {
	readonly context: FileContext;
}

/**
 * The workspace as the server sees it: settings, file texts, packs, the
 * project's targets, cached analyses, and the active target. It knows nothing
 * about the LSP connection; `lsp/` translates requests into calls on it.
 */
export class Session {
	readonly files: FileStore;
	readonly analyzer: Analyzer;
	// Set by `reload`, which the constructor calls.
	#packs!: PackRegistry;
	#projects!: Projects;
	#settings: Settings = DEFAULT_SETTINGS;
	#activeTarget: string | undefined;
	private readonly tokenCache = new Map<string, { text: string; base: number; tokens: readonly Token[] }>();

	constructor(private readonly options: SessionOptions) {
		this.files = new FileStore({ userPaths: [], ...this.bundled() });
		this.analyzer = new Analyzer(this.files);
		this.reload();
	}

	get settings(): Settings {
		return this.#settings;
	}
	get packs(): PackRegistry {
		return this.#packs;
	}
	get projects(): Projects {
		return this.#projects;
	}
	get activeTarget(): string | undefined {
		return this.#activeTarget;
	}
	get roots(): readonly string[] {
		return this.options.roots;
	}

	/** Applies settings, reloading packs and projects only when `needsReload` says so. */
	configure(settings: Settings): void {
		const reload = needsReload(this.#settings, settings);
		this.#settings = settings;
		if (reload) {
			this.reload();
		}
		const projects = this.#projects;
		this.#activeTarget = [settings.target, this.#activeTarget].find((name) => projects.hasTarget(name)) ?? projects.defaultTarget;
	}

	selectTarget(name: string): boolean {
		if (!this.#projects.hasTarget(name)) {
			return false;
		}
		this.#activeTarget = name;
		return true;
	}

	/** An open document's text changed in the editor. */
	didChange(uri: string, text: string): void {
		this.files.setOverlay(uri, text);
		this.#projects.fileChanged(uri);
	}

	/** An open document was closed; its text now comes from disk. */
	didClose(uri: string): void {
		this.files.setOverlay(uri, undefined);
		this.#projects.fileChanged(uri);
	}

	/** A file changed on disk. Returns true when settings must be re-read (`p4project.json`). */
	fileChangedOnDisk(uri: string): boolean {
		this.files.invalidate(uri);
		if (path.basename(uri) === 'p4project.json') {
			return true;
		}
		this.#projects.fileChanged(uri);
		return false;
	}

	/** The active target as it applies to `uri`: its project's default when that project has no target by the name. */
	activeTargetFor(uri: string): string | undefined {
		return this.#projects.activeFor(uri, this.#activeTarget);
	}

	contextOf(uri: string): FileContext {
		return this.#projects.contextOf(uri, this.#activeTarget);
	}

	/** The unit that reads `uri` under the active target, analysed. */
	analysisFor(uri: string): Analysis {
		return this.analyzer.analyzeSpec(this.specFor(uri, this.contextOf(uri)));
	}

	locate(uri: string, position: { line: number; character: number }): Located | undefined {
		const context = this.contextOf(uri);
		const analysis = this.analyzer.analyzeSpec(this.specFor(uri, context));
		const offset = analysis.map.toOffset(uri, position);
		if (offset === undefined) {
			return undefined;
		}
		return { analysis, uri, context, offset, tokens: this.tokensFor(analysis, uri) };
	}

	/**
	 * The file's tokens as written, placed at its offset in the unit. Not the
	 * unit's tokens: those are preprocessed (inactive `#if` code dropped, macros
	 * expanded), and features need what the user sees. Cached until the text changes.
	 */
	tokensFor(analysis: Analysis, uri: string): readonly Token[] {
		const text = this.files.getText(uri) ?? '';
		const base = analysis.map.file(uri)?.base ?? 0;
		const cached = this.tokenCache.get(uri);
		if (cached?.text === text && cached.base === base) {
			return cached.tokens;
		}
		const tokens = shiftTokens(lex(text).tokens, base);
		this.tokenCache.set(uri, { text, base, tokens });
		return tokens;
	}

	/**
	 * The (target, entry) pairs to compile after `uri` is saved. None in an
	 * untrusted workspace: the compiler command can come from its `p4project.json`.
	 */
	unitsToCompile(uri: string): Array<{ target: Target; entry: string }> {
		const { enabled, allTargets } = this.#settings.compiler;
		if (!enabled || !this.options.trusted) {
			return [];
		}
		const active = this.activeTargetFor(uri);
		return this.#projects.unitsReading(uri).filter(({ target }) => allTargets || target.name === active);
	}

	/** Every target's unit that reads `uri`, analysed. */
	unitsReading(uri: string): Array<{ target: Target; analysis: Analysis }> {
		return this.#projects
			.unitsReading(uri)
			.map(({ target, entry }) => ({ target, analysis: this.analyzer.analyzeSpec(targetSpec(target, entry)) }));
	}

	/** Every unit of every target, plus `origin` if it is a standalone file. For references and rename. */
	allUnits(origin?: Analysis): Analysis[] {
		const units = this.#projects.targets.flatMap((t) => t.entries.map((e) => this.analyzer.analyzeSpec(targetSpec(t, e))));
		return origin && !units.includes(origin) ? [origin, ...units] : units;
	}

	/** Folders searched for `#include <...>`: user paths, the pack's, then the bundled library. */
	libraryPaths(pack: PackInfo | undefined): string[] {
		const bundled = this.files.bundledPath;
		return [...this.files.userPaths, ...(pack?.includePaths ?? []), ...(bundled ? [bundled] : [])];
	}

	/**
	 * Whether `uri` is a vendor header: the bundled p4c library or a pack's include folder.
	 * Those are only correct as part of the top-level header that includes them in order.
	 */
	isLibraryFile(uri: string): boolean {
		const file = uriToPath(uri);
		const bundled = this.files.bundledPath;
		const folders = [...(bundled ? [bundled] : []), ...this.#packs.all().flatMap((pack) => pack.includePaths)];
		return file !== undefined && folders.some((folder) => isInside(file, folder));
	}

	/** Folders searched for `#include` completions in `uri`: its own folder first. */
	includeSearchPath(uri: string, analysis: Analysis | undefined): string[] {
		const own = uriToPath(uri);
		return [...(own ? [path.dirname(own)] : []), ...this.libraryPaths(analysis?.unit.spec.pack)];
	}

	private specFor(uri: string, context: FileContext): UnitSpec {
		if (context.kind === 'target') {
			return targetSpec(context.target, context.entry);
		}
		const pack = this.#packs.detect(this.#projects.of(uri)?.graph.reachableIncludeNames(uri) ?? []);
		return { entryUri: uri, defines: this.#settings.defines, ...(pack ? { pack } : {}) };
	}

	private reload(): void {
		const roots = this.options.roots;
		const userPaths = this.#settings.includePaths.flatMap((dir) => (path.isAbsolute(dir) ? [dir] : roots.map((r) => path.resolve(r, dir))));
		this.files.setOptions({ userPaths, ...this.bundled() });
		this.#packs = this.loadPacks();
		this.#projects = this.newProjects();
		this.#projects.scan();
		this.analyzer.invalidate();
		this.tokenCache.clear();
		for (const project of this.#projects.overfull) {
			this.options.log(
				`More than ${this.#settings.maxAutoEntries} entries in ${project.root}; add a p4project.json there to choose targets.`
			);
		}
	}

	private bundled(): { bundledPath?: string } {
		return this.options.bundledIncludePath ? { bundledPath: this.options.bundledIncludePath } : {};
	}

	private loadPacks(): PackRegistry {
		const workspacePacks = this.options.trusted ? this.options.roots.map((r) => path.join(r, '.p4packs')) : [];
		const folders = [...this.options.packFolders, ...this.#settings.packs, ...workspacePacks];
		const registry = new PackRegistry(folders, { builtinRules: BUILTIN_PACK_RULES, allowCode: this.options.trusted });
		for (const error of registry.errors) {
			this.options.log(error);
		}
		return registry;
	}

	private newProjects(): Projects {
		const { exclude, maxAutoEntries, defines } = this.#settings;
		return new Projects(this.options.roots, this.files, this.#packs, { exclude, maxAutoEntries, defines });
	}
}

export function targetSpec(target: Target, entry: string): UnitSpec {
	return { entryUri: entry, defines: target.defines, ...(target.pack ? { pack: target.pack } : {}) };
}

function isInside(file: string, folder: string): boolean {
	const relative = path.relative(folder, file);
	return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
