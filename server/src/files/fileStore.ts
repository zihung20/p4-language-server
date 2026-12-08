import { readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { isInside, pathToUri, uriToPath } from './uri.js';

export interface IncludeResolution {
	/** The `#include` target as written. */
	readonly target: string;
	readonly uri?: string;
	readonly searched: readonly string[];
}

export interface FileStoreOptions {
	/** Searched by every program: the always-on packs' include folders (`core.p4`). */
	readonly libraryPaths: readonly string[];
}

/** A file read from disk, kept until its modification time changes. */
interface DiskFile {
	readonly mtimeMs: number;
	readonly text: string;
}

/** File text with open editor buffers taking precedence over disk. */
export class FileStore {
	private readonly overlays = new Map<string, string>();
	private readonly disk = new Map<string, DiskFile>();

	constructor(private options: FileStoreOptions) {}

	get libraryPaths(): readonly string[] {
		return this.options.libraryPaths;
	}

	setOptions(options: FileStoreOptions): void {
		this.options = options;
	}

	setOverlay(uri: string, text: string | undefined): void {
		if (text === undefined) {
			this.overlays.delete(uri);
		} else {
			this.overlays.set(uri, text);
		}
	}

	/** The files open in the editor: every one has an overlay from the moment it opens until it closes. */
	overlayUris(): string[] {
		return [...this.overlays.keys()];
	}

	getText(uri: string): string | undefined {
		return this.overlays.get(uri) ?? this.readDisk(uri);
	}

	invalidate(uri: string): void {
		this.disk.delete(uri);
	}

	/**
	 * Search order follows cpp as p4c runs it: the includer's folder (quoted form
	 * only), `searchPaths` (the project's include paths, then the pack's), the
	 * always-on library. An angle include still falls back to the includer's
	 * folder, since real programs write `#include <local.p4>`.
	 */
	resolve(
		target: string,
		isAngled: boolean,
		fromUri: string,
		searchPaths: readonly string[] = []
	): IncludeResolution {
		const fromPath = uriToPath(fromUri);
		const includerFolder = fromPath ? [path.dirname(fromPath)] : [];
		const libraryPaths = this.options.libraryPaths;
		const dirs = isAngled
			? [...searchPaths, ...libraryPaths, ...includerFolder]
			: [...includerFolder, ...searchPaths, ...libraryPaths];
		const searched: string[] = [];
		for (const dir of dirs) {
			const candidate = path.resolve(dir, target);
			searched.push(candidate);
			if (this.exists(candidate)) {
				return { target, uri: pathToUri(candidate), searched };
			}
		}
		return { target, searched };
	}

	/** True for files in the always-on library or the unit's pack, which must not be edited. */
	isLibrary(uri: string, packPaths: readonly string[] = []): boolean {
		const filePath = uriToPath(uri);
		if (!filePath) {
			return false;
		}
		const roots = [...this.options.libraryPaths, ...packPaths];
		return roots.some((root) => isInside(root, filePath));
	}

	private readDisk(uri: string): string | undefined {
		const filePath = uriToPath(uri);
		if (!filePath) {
			return undefined;
		}
		try {
			const mtimeMs = statSync(filePath).mtimeMs;
			const cached = this.disk.get(uri);
			if (cached?.mtimeMs === mtimeMs) {
				return cached.text;
			}
			const text = readFileSync(filePath, 'utf8');
			this.disk.set(uri, { mtimeMs, text });
			return text;
		} catch {
			return undefined;
		}
	}

	private exists(filePath: string): boolean {
		if (this.overlays.has(pathToUri(filePath))) {
			return true;
		}
		try {
			return statSync(filePath).isFile();
		} catch {
			return false;
		}
	}
}
