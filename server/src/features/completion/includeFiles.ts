import { CompletionItemKind, type CompletionItem } from 'vscode-languageserver';
import { type Dirent, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { SORT } from './items.js';

/** Files and folders under `prefix` in each search path, after `#include <` or `#include "`. */
export function includeFileCompletions(prefix: string, searchPaths: readonly string[]): CompletionItem[] {
	const directory = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/') + 1) : '';
	const items = new Map<string, CompletionItem>();
	for (const searchPath of searchPaths) {
		for (const entry of readDirectory(path.join(searchPath, directory))) {
			const item = includeItem(entry, directory, searchPath);
			// The first search path wins, as it does for the compiler.
			if (item && !items.has(item.label)) {
				items.set(item.label, item);
			}
		}
	}
	return [...items.values()];
}

function readDirectory(directory: string): Dirent[] {
	try {
		return readdirSync(directory, { withFileTypes: true });
	} catch {
		return [];
	}
}

function includeItem(entry: Dirent, directory: string, searchPath: string): CompletionItem | undefined {
	if (entry.isDirectory()) {
		const label = `${directory}${entry.name}/`;
		return { label, kind: CompletionItemKind.Folder, sortText: SORT.normal + label };
	}
	if (!entry.name.endsWith('.p4')) {
		return undefined;
	}
	const label = `${directory}${entry.name}`;
	return { label, kind: CompletionItemKind.File, detail: searchPath, sortText: SORT.best + label };
}
