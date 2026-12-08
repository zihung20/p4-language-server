import * as path from 'node:path';
import type { FileStore } from '../files/index.js';

/**
 * `#include` lines matched without evaluating `#if`, so a file behind
 * `#ifdef TOFINO2` still belongs to the project. Also matches `#include MACRO`
 * as unresolvable, which is harmless.
 */
const INCLUDE_LINE = /^[ \t]*#[ \t]*include[ \t]*([<"])([^>"\n]+)[>"]/gm;

export interface IncludeEdge {
	readonly target: string;
	readonly system: boolean;
	readonly uri?: string;
}

/** Which workspace file includes which, built from a text scan of every file. */
export class IncludeGraph {
	private readonly edges = new Map<string, IncludeEdge[]>();
	private readonly reachCache = new Map<string, Map<string, string | undefined>>();

	constructor(private readonly store: FileStore) {}

	get files(): string[] {
		return [...this.edges.keys()];
	}

	/**
	 * (Re)scans one file; call on open, change and file-system events. Returns
	 * whether its includes changed, so callers skip work on ordinary edits.
	 */
	update(uri: string): boolean {
		const text = this.store.getText(uri);
		const found = text === undefined ? undefined : this.scanIncludes(uri, text);
		const before = this.edges.get(uri);
		if (sameEdges(before, found)) {
			return false;
		}
		this.reachCache.clear();
		if (found) {
			this.edges.set(uri, found);
		} else {
			this.edges.delete(uri);
		}
		return true;
	}

	private scanIncludes(uri: string, text: string): IncludeEdge[] {
		return [...text.matchAll(INCLUDE_LINE)].map((match) => {
			const system = match[1] === '<';
			const target = match[2]!.trim();
			const resolved = this.store.resolve(target, system, uri);
			return { target, system, ...(resolved.uri ? { uri: resolved.uri } : {}) };
		});
	}

	remove(uri: string): void {
		this.reachCache.clear();
		this.edges.delete(uri);
	}

	includesOf(uri: string): readonly IncludeEdge[] {
		return this.edges.get(uri) ?? [];
	}

	/** Workspace files that no other workspace file includes. */
	roots(): string[] {
		const included = new Set<string>();
		for (const edges of this.edges.values()) {
			for (const e of edges) {
				if (e.uri) {
					included.add(e.uri);
				}
			}
		}
		return this.files.filter((uri) => !included.has(uri));
	}

	/** Breadth-first from `entry`: every reachable file with the file that first included it. */
	reach(entry: string): ReadonlyMap<string, string | undefined> {
		const cached = this.reachCache.get(entry);
		if (cached) {
			return cached;
		}
		const parent = new Map<string, string | undefined>([[entry, undefined]]);
		const queue = [entry];
		while (queue.length > 0) {
			const uri = queue.shift()!;
			for (const edge of this.includesOf(uri)) {
				if (!edge.uri || parent.has(edge.uri)) {
					continue;
				}
				parent.set(edge.uri, uri);
				if (this.edges.has(edge.uri)) {
					queue.push(edge.uri);
				}
			}
		}
		this.reachCache.set(entry, parent);
		return parent;
	}

	/** Base names of every include target reachable from `entry`, resolved or not. */
	reachableIncludeNames(entry: string): Set<string> {
		const names = new Set<string>();
		for (const uri of this.reach(entry).keys()) {
			for (const edge of this.includesOf(uri)) {
				names.add(path.basename(edge.target));
			}
		}
		return names;
	}

	/** Entry first, then each includer down to `uri`. */
	chain(entry: string, uri: string): string[] | undefined {
		const parent = this.reach(entry);
		if (!parent.has(uri)) {
			return undefined;
		}
		const out: string[] = [];
		for (let at: string | undefined = uri; at; at = parent.get(at)) {
			out.unshift(at);
		}
		return out;
	}
}

function sameEdges(a: readonly IncludeEdge[] | undefined, b: readonly IncludeEdge[] | undefined): boolean {
	if (a === undefined || b === undefined) {
		return a === b;
	}
	return (
		a.length === b.length && a.every((edge, i) => edge.target === b[i]!.target && edge.system === b[i]!.system && edge.uri === b[i]!.uri)
	);
}
