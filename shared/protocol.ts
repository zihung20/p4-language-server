// Custom messages between the extension (client/) and the server (server/),
// on top of standard LSP. Both sides import these, so names and payloads
// cannot drift apart.
import {
	NotificationType,
	NotificationType0,
	RequestType,
	type Position,
	type Range
} from 'vscode-languageserver-protocol';

/** One target as the target picker lists it. */
interface TargetSummary {
	readonly name: string;
	/** The pack's architecture, e.g. `tna`. */
	readonly architecture?: string;
	/** Entry files, relative to the workspace. */
	readonly entries: readonly string[];
}

export interface TargetsResult {
	readonly active?: string;
	readonly targets: readonly TargetSummary[];
}

export interface UriParams {
	readonly uri: string;
}

export interface PositionParams extends UriParams {
	readonly position: Position;
}

/** The targets of the project that contains `uri` (every project's without one), and which one is active. */
export const TargetsRequest = new RequestType<{ readonly uri?: string }, TargetsResult, void>('p4/targets');

/** Makes `name` the active target. Returns false if there is no such target. */
export const SelectTargetRequest = new RequestType<{ readonly name: string }, boolean, void>('p4/selectTarget');

/** The target a file is checked under, or `standalone`. */
export interface FileStatus {
	readonly label: string;
	/** The selected target, set when it does not include the file, so `label` names another target. */
	readonly notIncludedBy?: string;
}
export const FileStatusRequest = new RequestType<UriParams, FileStatus, void>('p4/fileStatus');

/** Sent after the server reads files or targets again, when the answer to `p4/fileStatus` may have changed. */
export const FileStatusChangedNotification = new NotificationType0('p4/fileStatusChanged');

/** Files from the active target's entry down to this file. */
export const IncludeChainRequest = new RequestType<UriParams, string[], void>('p4/includeChain');

/** The exact text the server analyses for this file: its unit, file by file. */
export const FlattenedUnitRequest = new RequestType<UriParams, string, void>('p4/flattenedUnit');

/** A readable description of the symbol at a position and every declaration it links to. */
export const SymbolAtCursorRequest = new RequestType<PositionParams, string, void>('p4/symbolAtCursor');

export interface CompilingParams {
	readonly target: string;
	readonly running: boolean;
}

/** Sent when the compiler starts and stops for a target, for the status bar spinner. */
export const CompilingNotification = new NotificationType<CompilingParams>('p4/compiling');

/** What the extension passes to the server in `initialize`. */
export interface InitOptions {
	/** The bundled `packs/` folder. */
	readonly bundledPacksPath?: string;
	/** Pack folders contributed by other extensions (`contributes.p4Packs`). */
	readonly extensionPacks?: readonly string[];
	/** Whether the workspace is trusted; untrusted means no compiler and no pack code. */
	readonly trusted?: boolean;
	/** The target picked last time this folder was open. */
	readonly target?: string;
}

export interface InactiveRangesParams extends UriParams {
	readonly ranges: readonly Range[];
}

/** The parts of an open file that an `#if` switches off, sent with its diagnostics, for the client to dim. */
export const InactiveRangesNotification = new NotificationType<InactiveRangesParams>('p4/inactiveRanges');
