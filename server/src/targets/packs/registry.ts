import { existsSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { loadPack, type LoadOptions } from './loadPack.js';
import type { Pack } from './pack.js';

/**
 * Packs by id. Folders are given in priority order, lowest first, so a later
 * pack with the same id replaces an earlier one.
 */
export class PackRegistry {
	private readonly packs = new Map<string, Pack>();
	readonly errors: string[] = [];

	constructor(folders: readonly string[], options: LoadOptions) {
		for (const folder of folders) {
			this.loadFolder(folder, options);
		}
	}

	get(id: string): Pack | undefined {
		return this.packs.get(id);
	}

	all(): Pack[] {
		return [...this.packs.values()];
	}

	/** Include folders of the always-on packs, searched by every program. */
	alwaysOnIncludePaths(): string[] {
		return this.all()
			.filter((pack) => pack.alwaysOn)
			.flatMap((pack) => pack.includePaths);
	}

	/**
	 * The pack named by one of `includeNames` (as written). The longest match
	 * wins, so `<dpdk/pna.p4>` picks pna-dpdk over the generic pna.
	 */
	detect(includeNames: Iterable<string>): Pack | undefined {
		const names = [...includeNames];
		const isIncluded = (file: string): boolean => names.some((name) => name === file || name.endsWith(`/${file}`));
		const matches = this.all().flatMap((pack) =>
			pack.detect.filter(isIncluded).map((file) => ({ pack, length: file.length }))
		);
		const longestFirst = matches.sort((a, b) => b.length - a.length);
		return longestFirst[0]?.pack;
	}

	/** A folder may be one pack (has pack.json) or a folder of packs. */
	private loadFolder(folder: string, options: LoadOptions): void {
		const roots = existsSync(path.join(folder, 'pack.json')) ? [folder] : subfolders(folder);
		for (const root of roots) {
			if (!existsSync(path.join(root, 'pack.json'))) {
				continue;
			}
			const pack = loadPack(root, options);
			if (typeof pack === 'string') {
				this.errors.push(pack);
			} else {
				this.packs.set(pack.id, pack);
			}
		}
	}
}

function subfolders(folder: string): string[] {
	try {
		return readdirSync(folder, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => path.join(folder, entry.name));
	} catch {
		return [];
	}
}
