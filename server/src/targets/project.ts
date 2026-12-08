import picomatch from 'picomatch';
import { globSync } from 'tinyglobby';
import type { Pack, PackRegistry } from './packs/index.js';
import { isInside, pathToUri, relativePosix, uriToPath, type FileStore } from '../files/index.js';
import { IncludeGraph } from './includeGraph.js';
import type { ProjectConfig } from './projectConfig.js';
import { targetEntries, type FileContext, type StandaloneContext, type Target, type TargetEntry } from './target.js';

/** One project's P4 files, their include graph, entries and targets. */
export class Project {
	readonly graph: IncludeGraph;
	private targetList: Target[] = [];
	private readonly exclude: readonly string[];
	/** Set when auto-detect found more entries than allowed. */
	tooManyEntries = false;

	/** `nested` are the folders of projects inside this one, which it skips. */
	constructor(
		readonly root: string,
		readonly config: ProjectConfig,
		store: FileStore,
		private readonly packs: PackRegistry,
		nested: readonly string[]
	) {
		this.graph = new IncludeGraph(store, config.includePaths);
		this.exclude = [...config.exclude, ...nested.map((dir) => `${relativePosix(root, dir)}/**`)];
	}

	get targets(): readonly Target[] {
		return this.targetList;
	}

	get defaultTarget(): string | undefined {
		return this.config.default ?? this.targetList[0]?.name;
	}

	target(name: string | undefined): Target | undefined {
		return this.targetList.find((target) => target.name === name);
	}

	scan(): void {
		const uris = this.listP4Files().map(pathToUri);
		this.graph.rebuild(uris);
		this.rebuildTargets();
	}

	/** A file changed, appeared or vanished. Targets are rebuilt only if its includes changed. */
	fileChanged(uri: string): void {
		if (this.isExcluded(uri)) {
			return;
		}
		if (this.graph.update(uri)) {
			this.rebuildTargets();
		}
	}

	/** The active target's unit for `uri` if it reads the file, else the first other target's. */
	contextOf(uri: string, activeTarget: string | undefined): FileContext {
		const units = this.unitsReading(uri);
		const unit = units.find(({ target }) => target.name === activeTarget) ?? units[0];
		if (!unit) {
			return this.standalone(uri);
		}
		return { kind: 'target', ...unit, notInActiveTarget: unit.target.name !== activeTarget };
	}

	/** A standalone file has no target to name its pack, so the headers it includes pick one. */
	private standalone(uri: string): StandaloneContext {
		const pack = this.detectPack([uri]);
		const { defines, includePaths } = this.config;
		const spec = { entryUri: uri, defines, includePaths, ...(pack ? { pack } : {}) };
		return { kind: 'standalone', spec, rules: pack?.rules ?? [], ruleSettings: this.config.rules };
	}

	unitsReading(uri: string): TargetEntry[] {
		return this.targetList.flatMap(targetEntries).filter(({ entry }) => this.reads(entry, uri));
	}

	private reads(entry: string, uri: string): boolean {
		return entry === uri || this.graph.reach(entry).has(uri);
	}

	private rebuildTargets(): void {
		this.targetList = this.config.targets ? this.configuredTargets(this.config.targets) : this.detectTargets();
	}

	/** One target per pack the roots reach; none when there are more entries than `maxAutoEntries`. */
	private detectTargets(): Target[] {
		const entriesByPack = this.rootsByPack();
		const entryCount = [...entriesByPack.values()].flat().length;
		this.tooManyEntries = entryCount > this.config.maxAutoEntries;
		if (this.tooManyEntries) {
			return [];
		}
		const packs = [...entriesByPack.keys()];
		return [...entriesByPack].map(([pack, entries]) => this.detectedTarget(pack, entries, packs));
	}

	/** Each root under the pack its includes reach; a root that reaches no pack is no entry. */
	private rootsByPack(): Map<Pack, string[]> {
		const entriesByPack = new Map<Pack, string[]>();
		for (const root of this.graph.roots()) {
			const pack = this.detectPack([root]);
			if (pack) {
				entriesByPack.set(pack, [...(entriesByPack.get(pack) ?? []), root]);
			}
		}
		return entriesByPack;
	}

	/** `packs` are all the packs detected here, which decide whether the device name is unique. */
	private detectedTarget(pack: Pack, entries: string[], packs: readonly Pack[]): Target {
		const { defines, includePaths, rules: ruleSettings } = this.config;
		return { name: targetName(pack, packs), pack, entries: entries.sort(), defines, includePaths, ruleSettings };
	}

	private configuredTargets(targets: NonNullable<ProjectConfig['targets']>): Target[] {
		return Object.entries(targets).map(([name, target]) => {
			const entries = this.filesMatching(target.entries);
			const pack = target.pack ? this.packs.get(target.pack) : this.detectPack(entries);
			return {
				name,
				...(pack ? { pack } : {}),
				entries: entries.sort(),
				defines: { ...this.config.defines, ...target.defines },
				includePaths: this.config.includePaths,
				ruleSettings: this.config.rules,
				...(target.compiler ? { compiler: target.compiler } : {})
			};
		});
	}

	/** Scanned files whose project-relative path matches one of `globs`. */
	private filesMatching(globs: readonly string[]): string[] {
		const matchers = globs.map((glob) => picomatch(glob));
		return this.graph.files.filter((uri) => {
			const relativePath = this.relativePath(uri);
			return relativePath !== undefined && matchers.some((matches) => matches(relativePath));
		});
	}

	/** The pack picked by the headers `entries` include, for a target or file that names none. */
	private detectPack(entries: readonly string[]): Pack | undefined {
		const includeNames = entries.flatMap((entry) => [...this.graph.reachableIncludeNames(entry)]);
		return this.packs.detect(includeNames);
	}

	/** Every `.p4` file in the project; excluded folders are not walked into. */
	private listP4Files(): string[] {
		return globSync('**/*.p4', { cwd: this.root, ignore: [...this.exclude], absolute: true, dot: true });
	}

	private isExcluded(uri: string): boolean {
		const relativePath = this.relativePath(uri);
		return relativePath === undefined || picomatch.isMatch(relativePath, [...this.exclude], { dot: true });
	}

	private relativePath(uri: string): string | undefined {
		const filePath = uriToPath(uri);
		if (!filePath) {
			return undefined;
		}
		return isInside(this.root, filePath) ? relativePosix(this.root, filePath) : undefined;
	}
}

/** Named after the device, e.g. `bmv2`; by pack id when two packs here share a device or name none. */
function targetName(pack: Pack, packs: readonly Pack[]): string {
	const shared = packs.filter((other) => other.target === pack.target).length > 1;
	return pack.target && !shared ? pack.target : pack.id;
}
