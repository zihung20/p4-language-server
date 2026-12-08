import {
	DidChangeConfigurationNotification,
	type Connection,
	type DidChangeWatchedFilesParams,
	type TextDocumentChangeEvent,
	type TextDocuments
} from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { SelectTargetRequest } from '../../../../shared/protocol.js';
import type { Session } from '../session/session.js';
import { readSettings, type RawSettings } from '../session/settings.js';
import type { DiagnosticsPublisher } from './diagnosticsPublisher.js';

type DocumentEvent = TextDocumentChangeEvent<TextDocument>;

/**
 * The messages that change the workspace: an open file, a file on disk, the settings, or the target.
 * Each updates the Session, then tells the publisher, since errors may have changed.
 */
export class WorkspaceChanges {
	constructor(
		private readonly session: Session,
		private readonly publisher: DiagnosticsPublisher
	) {}

	register(connection: Connection, documents: TextDocuments<TextDocument>): void {
		documents.onDidChangeContent((event) => this.edited(event));
		documents.onDidSave((event) => this.saved(event));
		documents.onDidClose((event) => this.closed(event));
		connection.onDidChangeWatchedFiles((params) => this.changedOnDisk(params));
		connection.onInitialized(() => this.ready(connection));
		connection.onDidChangeConfiguration(() => void this.refreshSettings(connection));
		connection.onRequest(SelectTargetRequest, ({ name }) => this.selectTarget(name));
	}

	/** Also sent when a file opens: from then on the Session reads VS Code's text in place of the disk. */
	private edited({ document }: DocumentEvent): void {
		this.session.fileEdited(document.uri, document.getText());
		this.publisher.publishSoon();
	}

	private saved({ document }: DocumentEvent): void {
		this.publisher.compileSoon(document.uri);
	}

	private closed({ document }: DocumentEvent): void {
		this.session.fileClosed(document.uri);
		this.publisher.clear(document.uri);
	}

	/** Files changed by another program, such as a `git checkout` or an edited p4project.json. */
	private changedOnDisk({ changes }: DidChangeWatchedFilesParams): void {
		for (const { uri } of changes) {
			this.session.fileChangedOnDisk(uri);
		}
		this.publisher.publishAll();
	}

	/** A request, so the client learns whether the name was a target. Every file is checked under the target. */
	private selectTarget(name: string): boolean {
		const selected = this.session.projects.selectTarget(name);
		if (selected) {
			this.publisher.publishAll();
		}
		return selected;
	}

	/** VS Code only sends setting changes once asked to, which it accepts after `initialize`. */
	private ready(connection: Connection): void {
		const registering = connection.client.register(DidChangeConfigurationNotification.type, undefined);
		// A client that refuses still works; it just never sends setting changes.
		registering.catch((error: unknown) => connection.console.log(`settings will not update: ${String(error)}`));
		void this.refreshSettings(connection);
	}

	/**
	 * Settings change every file's diagnostics, so all open files are sent again.
	 * Nothing awaits this, so it logs its own errors: an unhandled rejection would stop the server.
	 */
	private async refreshSettings(connection: Connection): Promise<void> {
		try {
			const raw = await fetchSettings(connection);
			const settings = readSettings(raw);
			this.session.configure(settings);
			this.publisher.publishAll();
		} catch (error) {
			connection.console.error(`reading the p4 settings failed: ${String(error)}`);
		}
	}
}

/** The `p4` settings; undefined, so the defaults apply, when the client cannot send them. */
async function fetchSettings(connection: Connection): Promise<RawSettings | undefined> {
	try {
		const raw: RawSettings | undefined = await connection.workspace.getConfiguration('p4');
		return raw;
	} catch {
		return undefined;
	}
}
