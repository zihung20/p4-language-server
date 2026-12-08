// The shape of test/bench/results.json, which the benchmark writes and the docs read.

export interface Waits {
	/** Starting the server, until the first errors show. */
	readonly startupMs: number;
	/** The last key of a statement typed at normal speed, until the errors are up to date. */
	readonly editMs: number;
}

export interface Measured {
	readonly size: number;
	readonly waits: Waits;
}

export interface Stage {
	readonly name: string;
	readonly ms: number;
}

export interface Environment {
	readonly date: string;
	readonly node: string;
	readonly cpu: string;
	readonly memory: string;
}

export interface Results {
	readonly environment: Environment;
	/** Errors must be up to date this soon after a keystroke, in a program of `budgetLines`. */
	readonly budgetMs: number;
	readonly budgetLines: number;
	/** In a program of `budgetLines`. */
	readonly stages: readonly Stage[];
	/** By lines in one program. */
	readonly programs: readonly Measured[];
	/** By projects in one folder. */
	readonly projects: readonly Measured[];
}
