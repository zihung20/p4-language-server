import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';

export interface CompilerOverride {
	/** Prefix for the compiler command, e.g. `docker compose exec -T dev`. */
	readonly wrapper?: readonly string[];
	/** Host path prefix → path the compiler sees. */
	readonly pathMap?: Readonly<Record<string, string>>;
}

interface TargetConfig {
	readonly pack?: string;
	readonly entries: readonly string[];
	readonly defines?: Readonly<Record<string, string>>;
	readonly compiler?: CompilerOverride;
}

/** The optional `p4project.json` at a workspace root. */
export interface ProjectConfig {
	readonly default?: string;
	readonly exclude?: readonly string[];
	readonly targets: Readonly<Record<string, TargetConfig>>;
}

const PROJECT_FILE = 'p4project.json';

export function readProjectConfig(root: string): ProjectConfig | undefined {
	const file = path.join(root, PROJECT_FILE);
	const text = readTextFile(file);
	if (text === undefined) {
		return undefined;
	}
	const json = parseJsonc(text) as Partial<ProjectConfig> | undefined;
	if (!json || typeof json.targets !== 'object') {
		return undefined;
	}
	return { targets: json.targets, ...(json.default ? { default: json.default } : {}), ...(json.exclude ? { exclude: json.exclude } : {}) };
}

function readTextFile(file: string): string | undefined {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch {
		return undefined;
	}
}
