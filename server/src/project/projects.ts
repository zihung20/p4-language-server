import * as path from 'node:path';
import { globSync } from 'tinyglobby';
import type { PackRegistry } from '../packs/index.js';
import { uriToPath, type FileStore } from '../files/index.js';
import { ProjectModel, type FileContext, type ProjectSettings, type Target } from './projectModel.js';

/**
 * Every project in the workspace. A folder with its own `p4project.json` or
 * `.git` is a separate project, so opening a parent folder of several repos
 * does not mix their entries into one target. Each file belongs to the
 * deepest project that contains it.
 */
export class Projects {
	readonly #models: readonly ProjectModel[];
	readonly #roots: readonly string[];

	constructor(workspaceRoots: readonly string[], store: FileStore, packs: PackRegistry, settings: ProjectSettings) {
		// Deepest first, so `of` finds the innermost project.
		this.#roots = findProjectRoots(workspaceRoots, settings.exclude).sort((a, b) => b.length - a.length);
		this.#models = this.#roots.map((root) => {
			const nested = this.#roots.filter((other) => other !== root && isInside(root, other));
			const exclude = [...settings.exclude, ...nested.map((other) => `${path.relative(root, other).split(path.sep).join('/')}/**`)];
			return new ProjectModel([root], store, packs, { ...settings, exclude });
		});
	}

	scan(): void {
		for (const model of this.#models) {
			model.scan();
		}
	}

	/** The project that contains `uri`, if any. */
	of(uri: string): ProjectModel | undefined {
		const filePath = uriToPath(uri);
		const index = filePath === undefined ? -1 : this.#roots.findIndex((root) => isInside(root, filePath));
		return this.#models[index];
	}

	/** Every target of every project. Projects may share a target name, e.g. `bmv2`. */
	get targets(): readonly Target[] {
		return this.#models.flatMap((model) => model.targets);
	}

	/** Projects where auto-detect found more entries than allowed. */
	get overfull(): readonly ProjectModel[] {
		return this.#models.filter((model) => model.tooManyEntries);
	}

	hasTarget(name: string | undefined): boolean {
		return this.#models.some((model) => model.target(name) !== undefined);
	}

	/** The outermost project's default: the workspace folder's own. */
	get defaultTarget(): string | undefined {
		return this.#models.map((model) => model.defaultTarget).findLast((name) => name !== undefined);
	}

	/** `activeTarget` if the file's project has it, else that project's default. */
	activeFor(uri: string, activeTarget: string | undefined): string | undefined {
		const model = this.of(uri);
		return model?.target(activeTarget) ? activeTarget : model?.defaultTarget;
	}

	contextOf(uri: string, activeTarget: string | undefined): FileContext {
		return this.of(uri)?.contextOf(uri, this.activeFor(uri, activeTarget)) ?? { kind: 'standalone' };
	}

	unitsReading(uri: string): Array<{ target: Target; entry: string }> {
		return this.of(uri)?.unitsReading(uri) ?? [];
	}

	fileChanged(uri: string): void {
		this.of(uri)?.fileChanged(uri);
	}
}

/** The workspace roots, plus every folder under them with a `p4project.json` or a git repository. */
function findProjectRoots(workspaceRoots: readonly string[], exclude: readonly string[]): string[] {
	// Look for `.git/HEAD`: excluding `.git/**` would also hide the `.git` folder itself.
	const ignore = [...exclude.filter((glob) => glob !== '**/.git/**'), '**/.git/*/**'];
	const nested = workspaceRoots.flatMap((root) =>
		globSync(['**/p4project.json', '**/.git/HEAD'], { cwd: root, ignore, dot: true, absolute: true }).map((marker) =>
			path.dirname(marker.endsWith('HEAD') ? path.dirname(marker) : marker)
		)
	);
	return [...new Set([...workspaceRoots.map((root) => path.resolve(root)), ...nested.map((dir) => path.resolve(dir))])];
}

function isInside(root: string, filePath: string): boolean {
	const relative = path.relative(root, filePath);
	return !relative.startsWith('..') && !path.isAbsolute(relative);
}
