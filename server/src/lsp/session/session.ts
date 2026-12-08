import * as path from 'node:path';
import type { Diagnostic, Position } from 'vscode-languageserver';
import { type Analysis, Frontend, type Token } from '../../frontend/index.js';
import { Projects } from '../../targets/index.js';
import { FileStore, uriToPath } from '../../files/index.js';
import { DEFAULT_SETTINGS, type Settings } from './settings.js';
import { CheckResults } from './checkResults.js';
import { CompileResults, type CompileOptions } from './compileResults.js';
import type { Cursor } from '../../features/cursor.js';

export interface SessionOptions extends CompileOptions {
	readonly roots: readonly string[];
	/** Pack folders in priority order, lowest first. */
	readonly packFolders: readonly string[];
	/** The target picked last time this folder was open, which the client remembers. */
	readonly target?: string;
}

/**
 * Everything the server knows about the workspace, and every answer worked out from it: settings, file texts,
 * packs, projects, analyses, check and compiler results.
 */
export class Session {
	readonly files: FileStore;
	private readonly frontend: Frontend;
	readonly projects: Projects;
	private currentSettings: Settings = DEFAULT_SETTINGS;
	private readonly checks: CheckResults;
	private readonly compiler: CompileResults;

	constructor(private readonly options: SessionOptions) {
		this.files = new FileStore({ libraryPaths: [] });
		this.frontend = new Frontend(this.files, options.log);
		this.projects = new Projects({ ...options, files: this.files });
		this.checks = new CheckResults(this.projects, this.frontend);
		this.compiler = new CompileResults(this.projects, options);
	}

	get settings(): Settings {
		return this.currentSettings;
	}
	get roots(): readonly string[] {
		return this.options.roots;
	}

	/** The editor settings are read on every use, so changing them needs no reload. */
	configure(settings: Settings): void {
		this.currentSettings = settings;
	}

	fileEdited(uri: string, text: string): void {
		this.files.setOverlay(uri, text);
		this.fileChanged(uri);
	}

	/** An open document was closed; its text now comes from disk. */
	fileClosed(uri: string): void {
		this.files.setOverlay(uri, undefined);
		this.fileChanged(uri);
	}

	openFiles(): string[] {
		return this.files.overlayUris();
	}

	fileChangedOnDisk(uri: string): void {
		this.files.invalidate(uri);
		this.fileChanged(uri);
	}

	/** `uri`'s diagnostics: the front end's problems, then the last compile's. */
	diagnosticsFor(uri: string): Diagnostic[] {
		const own = this.checks.diagnosticsFor(uri, this.settings);
		const compiled = this.compiler.diagnosticsFor(uri);
		return [...own, ...compiled];
	}

	/** Runs the pack's compiler on every unit that reads `uri`; `diagnosticsFor` includes the result. */
	compile(uri: string): Promise<void> {
		return this.compiler.compileUnitsReading(uri);
	}

	// #region locate
	/** The unit that reads `uri` under the active target, analysed. */
	analysisFor(uri: string): Analysis {
		return this.frontend.analyze(this.projects.contextOf(uri));
	}

	/**
	 * Finds the unit that reads `uri`, analyses it, and turns `position` into
	 * an offset in it; undefined when the unit does not read the file.
	 */
	locate(uri: string, position: Position): Cursor | undefined {
		const analysis = this.analysisFor(uri);
		const offset = analysis.map.toOffset(uri, position);
		if (offset === undefined) {
			return undefined;
		}
		return { analysis, uri, offset, tokens: this.tokensFor(analysis, uri) };
	}
	// #endregion locate

	/** `uri`'s tokens as the user wrote them. */
	tokensFor(analysis: Analysis, uri: string): readonly Token[] {
		return this.frontend.tokensOf(analysis, uri);
	}

	/** Every unit of every target, plus `origin` if it is a standalone file. For references and rename. */
	allUnits(origin?: Analysis): Analysis[] {
		const units = this.projects.allUnits().map((unit) => this.frontend.analyze(unit));
		const originIsStandalone = origin !== undefined && !units.includes(origin);
		return originIsStandalone ? [origin, ...units] : units;
	}

	/** Folders searched for `#include` completions in `uri`: its own folder first. */
	includeSearchPath(uri: string, analysis: Analysis): string[] {
		const file = uriToPath(uri);
		const ownFolder = file ? [path.dirname(file)] : [];
		return [...ownFolder, ...this.projects.includableFolders(analysis.unit.spec)];
	}

	/** Analyses and tokens made before a `p4project.json` changed may use the old projects and packs. */
	private fileChanged(uri: string): void {
		const projectsReloaded = this.projects.fileChanged(uri);
		if (projectsReloaded) {
			this.frontend.invalidate();
		}
	}
}
