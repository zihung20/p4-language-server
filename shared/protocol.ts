// Custom messages between the extension (client/) and the server (server/),
// on top of standard LSP. Both sides import these, so names and payloads
// cannot drift apart.
import { NotificationType, RequestType } from 'vscode-languageserver-protocol';

interface TargetInfo {
	readonly name: string;
	/** Pack id, e.g. `tna`. */
	readonly pack?: string;
	/** Entry files, relative to the workspace. */
	readonly entries: readonly string[];
}

export interface TargetsResult {
	readonly active?: string;
	readonly targets: readonly TargetInfo[];
}

export interface UriParams {
	readonly uri: string;
}

export interface PositionParams extends UriParams {
	readonly position: { readonly line: number; readonly character: number };
}

/** The targets of the project that contains `uri` (every project's without one), and which one is active. */
export const TargetsRequest = new RequestType<{ readonly uri?: string }, TargetsResult, void>('p4/targets');

/** Makes `name` the active target. Returns false if there is no such target. */
export const SelectTargetRequest = new RequestType<{ readonly name: string }, boolean, void>('p4/selectTarget');

/**
 * The target a file is checked under, or `standalone`. `selected` is set when that is not
 * the selected target, because the selected one does not include the file.
 */
export interface FileStatus {
	readonly label: string;
	readonly selected?: string;
}
export const FileStatusRequest = new RequestType<UriParams, FileStatus, void>('p4/fileStatus');

/** Files from the active target's entry down to this file. */
export const IncludeChainRequest = new RequestType<UriParams, string[], void>('p4/includeChain');

/** The exact text the server analyses for this file: its unit, file by file. */
export const FlattenedUnitRequest = new RequestType<UriParams, string, void>('p4/flattenedUnit');

/** A readable description of the symbol at a position and every declaration it links to. */
export const SymbolAtCursorRequest = new RequestType<PositionParams, string, void>('p4/symbolAtCursor');

/** Sent when the compiler starts and stops for a target, for the status bar spinner. */
export const CompilingNotification = new NotificationType<{ readonly target: string; readonly running: boolean }>('p4/compiling');

/** What the extension passes to the server in `initialize`. */
export interface InitOptions {
	/** The bundled standard library (`stdlib/`). */
	readonly bundledIncludePath?: string;
	/** The bundled `packs/` folder. */
	readonly bundledPacksPath?: string;
	/** Pack folders contributed by other extensions (`contributes.p4Packs`). */
	readonly extensionPacks?: readonly string[];
	/** Whether the workspace is trusted; untrusted means no compiler and no pack code. */
	readonly trusted?: boolean;
}
