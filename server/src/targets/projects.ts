import * as path from 'node:path';
import { globSync } from 'tinyglobby';
import { PackRegistry } from './packs/index.js';
import { isInside, uriToPath, type FileStore } from '../files/index.js';
import type { UnitSpec } from '../frontend/index.js';
import { Project } from './project.js';
import { targetEntries, type FileContext, type Target, type TargetEntry } from './target.js';
import {
	DEFAULT_CONFIG,
	DEFAULT_EXCLUDE,
	PROJECT_FILE,
	readProjectConfig,
	type ProjectConfig
} from './projectConfig.js';

/** A project's folder and its `p4project.json`, read before packs load since it names pack folders. */
interface ProjectSource {
	readonly root: string;
	readonly config: ProjectConfig;
}

export interface ProjectsOptions {
	readonly roots: readonly string[];
	/** Installed pack folders in priority order, lowest first. */
	readonly packFolders: readonly string[];
	/** An untrusted workspace loads no pack from its own folders. */
	readonly trusted: boolean;
	readonly target?: string;
	readonly files: FileStore;
	readonly log: (message: string) => void;
}

/** One read of the workspace, replaced whole when a `p4project.json` changes. */
interface Loaded {
	readonly packs: PackRegistry;
	readonly projects: readonly Project[];
}

/**
 * Every project in the workspace, its packs and targets, and the active target. A folder with its own
 * `p4project.json` or `.git` is a separate project, so opening a parent folder of several repos does not
 * mix their entries into one target. Each file belongs to the deepest project that contains it.
 */
export class Projects {
	private loaded: Loaded;
	private active: string | undefined;

	constructor(private readonly options: ProjectsOptions) {
		this.loaded = this.load();
		this.active = this.knownOrDefault(options.target);
	}

	/** The target the user picked, or the workspace folder's default. */
	get activeTarget(): string | undefined {
		return this.active;
	}

	/** False when no project has a target by that name. */
	selectTarget(name: string): boolean {
		if (!this.hasTarget(name)) {
			return false;
		}
		this.active = name;
		return true;
	}

	/** The active target if `uri`'s project has it, else that project's default. */
	activeTargetFor(uri: string): string | undefined {
		const project = this.projectOf(uri);
		return project?.target(this.active) ? this.active : project?.defaultTarget;
	}

	/** The unit that answers for `uri`: the active target's if it reads the file, else another's, else alone. */
	contextOf(uri: string): FileContext {
		const project = this.projectOf(uri);
		const context = project?.contextOf(uri, this.activeTargetFor(uri));
		return context ?? outsideProjects(uri);
	}

	unitsReading(uri: string): TargetEntry[] {
		return this.projectOf(uri)?.unitsReading(uri) ?? [];
	}

	allUnits(): TargetEntry[] {
		return this.targets.flatMap(targetEntries);
	}

	/** Folders searched for `#include <...>` in a unit: the project's, the pack's, then the always-on packs'. */
	libraryPaths(spec: UnitSpec): string[] {
		const projectPaths = spec.includePaths ?? [];
		const packPaths = spec.pack?.includePaths ?? [];
		return [...projectPaths, ...packPaths, ...this.options.files.libraryPaths];
	}

	/** Folders whose files an `#include` may name; before a first include picks a pack, any pack's. */
	includableFolders(spec: UnitSpec): string[] {
		const anyPack = spec.pack ? [] : this.loaded.packs.all().flatMap((pack) => pack.includePaths);
		return [...this.libraryPaths(spec), ...anyPack];
	}

	/** The targets of `uri`'s project, or of every project when there is no file or it is in none. */
	targetsFor(uri: string | undefined): readonly Target[] {
		const project = uri ? this.projectOf(uri) : undefined;
		return project?.targets ?? this.targets;
	}

	/** Every target of every project. Projects may share a target name, e.g. `bmv2`. */
	get targets(): readonly Target[] {
		return this.loaded.projects.flatMap((project) => project.targets);
	}

	configFor(uri: string): ProjectConfig {
		return this.projectOf(uri)?.config ?? DEFAULT_CONFIG;
	}

	/** The files from the entry down to `uri`, through their `#include` lines. */
	includeChain(uri: string): string[] {
		const context = this.contextOf(uri);
		if (context.kind === 'standalone') {
			return [uri];
		}
		return this.projectOf(uri)?.graph.chain(context.entry, uri) ?? [uri];
	}

	/** Whether `uri` is in some pack's include folder, such as a vendor header. */
	isLibraryFile(uri: string): boolean {
		const file = uriToPath(uri);
		const packIncludeFolders = this.loaded.packs.all().flatMap((pack) => pack.includePaths);
		return file !== undefined && packIncludeFolders.some((folder) => isInside(folder, file));
	}

	/**
	 * A file was edited, created or deleted. A `p4project.json` can change every project and pack, so all are
	 * read again and this returns true; any other file is scanned again in its own project.
	 */
	fileChanged(uri: string): boolean {
		if (path.basename(uri) === PROJECT_FILE) {
			this.loaded = this.load();
			this.active = this.knownOrDefault(this.active);
			return true;
		}
		this.projectOf(uri)?.fileChanged(uri);
		return false;
	}

	projectOf(uri: string): Project | undefined {
		const filePath = uriToPath(uri);
		return filePath === undefined
			? undefined
			: this.loaded.projects.find((project) => isInside(project.root, filePath));
	}

	/** Reads every `p4project.json`, the packs they name, and every project's files. */
	private load(): Loaded {
		const sources = findProjects(this.options.roots);
		const packs = this.loadPacks(sources);
		this.options.files.setOptions({ libraryPaths: packs.alwaysOnIncludePaths() });
		const projects = sources.map((source) => this.scanProject(source, sources, packs));
		return { packs, projects };
	}

	/** `name` if some project has a target by it; else the workspace folder's default, e.g. after a reload. */
	private knownOrDefault(name: string | undefined): string | undefined {
		return this.hasTarget(name) ? name : this.defaultTarget();
	}

	/**
	 * Installed packs first, then the folders each project lists in `packs`, which win on a shared id.
	 * Those can hold rule code, so an untrusted workspace loads none of them.
	 */
	private loadPacks(sources: readonly ProjectSource[]): PackRegistry {
		const { packFolders, trusted, log } = this.options;
		const projectFolders = trusted ? sources.flatMap(({ config }) => config.packs) : [];
		const registry = new PackRegistry([...packFolders, ...projectFolders], { allowCode: trusted });
		for (const error of registry.errors) {
			log(error);
		}
		return registry;
	}

	/** `sources` are deepest first, so `projectOf` finds the innermost project. */
	private scanProject(
		{ root, config }: ProjectSource,
		sources: readonly ProjectSource[],
		packs: PackRegistry
	): Project {
		const nestedRoots = sources
			.filter((other) => other.root !== root && isInside(root, other.root))
			.map((other) => other.root);
		const project = new Project(root, config, this.options.files, packs, nestedRoots);
		project.scan();
		if (project.tooManyEntries) {
			const tooMany = `More than ${config.maxAutoEntries} entries in ${root}`;
			this.options.log(`${tooMany}; list targets in its p4project.json or raise maxAutoEntries.`);
		}
		return project;
	}

	private hasTarget(name: string | undefined): boolean {
		return this.loaded.projects.some((project) => project.target(name) !== undefined);
	}

	/** The outermost project's default: the workspace folder's own. */
	private defaultTarget(): string | undefined {
		return this.loaded.projects.map((project) => project.defaultTarget).findLast((name) => name !== undefined);
	}
}

/** A file in no project is read alone, with the default settings. */
function outsideProjects(uri: string): FileContext {
	const spec = { entryUri: uri, defines: {}, includePaths: [] };
	return { kind: 'standalone', spec, rules: [], ruleSettings: DEFAULT_CONFIG.rules };
}

/** Every project under the workspace roots, deepest first. */
function findProjects(workspaceRoots: readonly string[]): ProjectSource[] {
	return findProjectRoots(workspaceRoots)
		.sort((a, b) => b.length - a.length)
		.map((root) => ({ root, config: readProjectConfig(root) }));
}

/** The workspace roots, plus every folder under them with a `p4project.json` or a git repository. */
function findProjectRoots(workspaceRoots: readonly string[]): string[] {
	// Look for `.git/HEAD`: excluding `.git/**` would also hide the `.git` folder itself.
	const ignore = [...DEFAULT_EXCLUDE.filter((glob) => glob !== '**/.git/**'), '**/.git/*/**'];
	const markers = workspaceRoots.flatMap((root) =>
		globSync([`**/${PROJECT_FILE}`, '**/.git/HEAD'], { cwd: root, ignore, dot: true, absolute: true })
	);
	const nestedRoots = markers.map(projectRootOf);
	const allRoots = [...workspaceRoots, ...nestedRoots].map((root) => path.resolve(root));
	return [...new Set(allRoots)];
}

/** The project folder a marker was found in: the folder of a p4project.json, or the folder holding .git. */
function projectRootOf(marker: string): string {
	const markerFolder = path.dirname(marker);
	return marker.endsWith('HEAD') ? path.dirname(markerFolder) : markerFolder;
}
