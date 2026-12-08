import type { Projects, TargetEntry } from '../../targets/index.js';

/** Which units a save compiles, and whose compiler errors a file shows. */
export class CompilePolicy {
	constructor(
		private readonly projects: Projects,
		private readonly trusted: boolean
	) {}

	/** The units that read `uri` and compile on save, of the targets `uri` shows errors for. */
	unitsToCompile(uri: string): TargetEntry[] {
		const units = this.projects.unitsReading(uri);
		return units.filter((unit) => this.showsTarget(uri, unit.target.name) && this.compilesOnSave(unit));
	}

	unitsCompiledOnSave(): TargetEntry[] {
		return this.projects.allUnits().filter((unit) => this.compilesOnSave(unit));
	}

	/** The active target, or every target with `compiler.allTargets` in `p4project.json`. */
	showsTarget(uri: string, target: string): boolean {
		const { allTargets } = this.projects.configFor(uri).compiler;
		return allTargets || target === this.projects.activeTargetFor(uri);
	}

	/**
	 * Never in an untrusted workspace: the compiler command can come from its
	 * `p4project.json`. A pack may leave its compiler off until a target turns it on.
	 */
	private compilesOnSave({ target, entry }: TargetEntry): boolean {
		const packCompiler = target.pack?.compiler;
		if (!packCompiler) {
			return false;
		}
		const projectAllows = this.trusted && this.projects.configFor(entry).compiler.enabled;
		const onByDefault = packCompiler.enabledByDefault !== false;
		const targetTurnsItOn = target.compiler !== undefined;
		return projectAllows && (onByDefault || targetTurnsItOn);
	}
}
