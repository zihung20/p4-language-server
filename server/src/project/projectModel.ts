import * as path from 'node:path';
import picomatch from 'picomatch';
import { globSync } from 'tinyglobby';
import type { Pack, PackRegistry } from '../packs/index.js';
import { pathToUri, uriToPath, type FileStore } from '../files/index.js';
import { IncludeGraph } from './includeGraph.js';
import { readProjectConfig, type CompilerOverride, type ProjectConfig } from './projectConfig.js';

export interface Target {
	readonly name: string;
	readonly pack?: Pack;
	readonly entries: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly compiler?: CompilerOverride;
}

export interface ProjectSettings {
	readonly exclude: readonly string[];
	readonly maxAutoEntries: number;
	readonly defines: Readonly<Record<string, string>>;
}

/** How a file is read: through an entry of a target, or alone. */
export type FileContext =
	| {
			readonly kind: 'target';
			readonly target: Target;
			readonly entry: string;
			/** The active target does not read the file; `target` is another one that does. */
			readonly notInActiveTarget: boolean;
	  }
	| { readonly kind: 'standalone' };

export const DEFAULT_EXCLUDE = ['**/node_modules/**', '**/.git/**', '**/build/**', '**/testdata/**'];

/** The workspace's P4 files, their include graph, entries and targets. */
export class ProjectModel {
	readonly graph: IncludeGraph;
	private targetList: Target[] = [];
	private config: ProjectConfig | undefined;
	/** Set when auto-detect found more entries than allowed. */
	tooManyEntries = false;

	constructor(
		private readonly roots: readonly string[],
		store: FileStore,
		private readonly packs: PackRegistry,
		private settings: ProjectSettings
	) {
		this.graph = new IncludeGraph(store);
	}

	/** The project's folder, for messages. */
	get root(): string {
		return this.roots.join(', ');
	}

	get targets(): readonly Target[] {
		return this.targetList;
	}

	get defaultTarget(): string | undefined {
		return this.config?.default ?? this.targetList[0]?.name;
	}

	target(name: string | undefined): Target | undefined {
		return this.targetList.find((t) => t.name === name);
	}

	/** Full rescan: files, includes, targets. */
	scan(settings: ProjectSettings = this.settings): void {
		this.settings = settings;
		this.config = this.roots.map(readProjectConfig).find((c) => c !== undefined);
		for (const uri of this.graph.files) {
			this.graph.remove(uri);
		}
		for (const file of this.listP4Files()) {
			this.graph.update(pathToUri(file));
		}
		this.targetList = this.config ? this.configuredTargets(this.config) : this.detectTargets();
	}

	/** A file changed, appeared or vanished. Targets are rebuilt only if its includes changed. */
	fileChanged(uri: string): void {
		const filePath = uriToPath(uri);
		if (!filePath || this.isExcluded(filePath)) {
			return;
		}
		if (this.graph.update(uri)) {
			this.targetList = this.config ? this.configuredTargets(this.config) : this.detectTargets();
		}
	}

	/** The active target's unit for `uri` if it reads the file, else the first other target's. */
	contextOf(uri: string, activeTarget: string | undefined): FileContext {
		const units = this.unitsReading(uri);
		const unit = units.find(({ target }) => target.name === activeTarget) ?? units[0];
		if (!unit) {
			return { kind: 'standalone' };
		}
		return { kind: 'target', ...unit, notInActiveTarget: unit.target.name !== activeTarget };
	}

	/** Every (target, entry) whose unit reads `uri`. */
	unitsReading(uri: string): Array<{ target: Target; entry: string }> {
		return this.targetList.flatMap((target) =>
			target.entries.filter((entry) => this.reads(entry, uri)).map((entry) => ({ target, entry }))
		);
	}

	private reads(entry: string, uri: string): boolean {
		return entry === uri || this.graph.reach(entry).has(uri);
	}

	private detectTargets(): Target[] {
		const byPack = new Map<string, string[]>();
		for (const root of this.graph.roots()) {
			const pack = this.packs.detect(this.graph.reachableIncludeNames(root));
			if (pack) {
				byPack.set(pack.id, [...(byPack.get(pack.id) ?? []), root]);
			}
		}
		const total = [...byPack.values()].reduce((n, list) => n + list.length, 0);
		this.tooManyEntries = total > this.settings.maxAutoEntries;
		if (this.tooManyEntries) {
			return [];
		}
		return [...byPack].map(([packId, entries]) => {
			const pack = this.packs.get(packId)!;
			return { name: pack.targetName, pack, entries: entries.sort(), defines: this.settings.defines };
		});
	}

	private configuredTargets(config: ProjectConfig): Target[] {
		const files = this.graph.files;
		return Object.entries(config.targets).map(([name, target]) => {
			const matchers = target.entries.map((glob) => picomatch(glob));
			const entries = files.filter((uri) => {
				const rel = this.relative(uri);
				return rel !== undefined && matchers.some((m) => m(rel));
			});
			const pack = target.pack
				? this.packs.get(target.pack)
				: this.packs.detect(entries.flatMap((e) => [...this.graph.reachableIncludeNames(e)]));
			return {
				name,
				...(pack ? { pack } : {}),
				entries: entries.sort(),
				defines: { ...this.settings.defines, ...target.defines },
				...(target.compiler ? { compiler: target.compiler } : {})
			};
		});
	}

	/** Every `.p4` file under the roots; excluded folders are not walked into. */
	private listP4Files(): string[] {
		const ignore = [...this.settings.exclude, ...(this.config?.exclude ?? [])];
		return this.roots.flatMap((root) => globSync('**/*.p4', { cwd: root, ignore, absolute: true, dot: true }));
	}

	private isExcluded(filePath: string): boolean {
		const patterns = [...this.settings.exclude, ...(this.config?.exclude ?? [])];
		const rel = this.relative(pathToUri(filePath));
		return rel === undefined || picomatch.isMatch(rel, patterns, { dot: true });
	}

	private relative(uri: string): string | undefined {
		const filePath = uriToPath(uri);
		if (!filePath) {
			return undefined;
		}
		for (const root of this.roots) {
			const rel = path.relative(root, filePath);
			if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
				return rel.split(path.sep).join('/');
			}
		}
		return undefined;
	}
}
