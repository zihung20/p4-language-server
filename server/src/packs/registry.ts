import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadPack, type LoadOptions } from './loadPack.js';
import type { Pack } from './types.js';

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

	/** The pack whose architecture file is among `includeNames`. */
	detect(includeNames: Iterable<string>): Pack | undefined {
		const names = new Set([...includeNames].map((n) => path.basename(n)));
		return this.all().find((pack) => pack.detect.some((file) => names.has(file)));
	}

	/** A folder may be one pack (has pack.json) or a folder of packs. */
	private loadFolder(folder: string, options: LoadOptions): void {
		const roots = fs.existsSync(path.join(folder, 'pack.json')) ? [folder] : subfolders(folder);
		for (const root of roots) {
			if (!fs.existsSync(path.join(root, 'pack.json'))) {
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
		return fs
			.readdirSync(folder, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => path.join(folder, entry.name));
	} catch {
		return [];
	}
}
