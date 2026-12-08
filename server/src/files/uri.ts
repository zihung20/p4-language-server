import * as path from 'node:path';
import { URI, Utils } from 'vscode-uri';

export function uriToPath(uri: string): string | undefined {
	try {
		const parsed = URI.parse(uri);
		return parsed.scheme === 'file' ? parsed.fsPath : undefined;
	} catch {
		return undefined;
	}
}

export function pathToUri(filePath: string): string {
	return URI.file(filePath).toString();
}

/** The file name of a URI, for messages: `file:///a/b/top.p4` gives `top.p4`. */
export function uriBasename(uri: string): string {
	try {
		return Utils.basename(URI.parse(uri));
	} catch {
		return uri;
	}
}

/** A file as the user would name it: relative to the workspace root that holds it. */
export function fileLabel(uri: string, roots: readonly string[]): string {
	const filePath = uriToPath(uri) ?? uri;
	const root = roots.find((r) => filePath.startsWith(r));
	return root ? path.relative(root, filePath) : filePath;
}
