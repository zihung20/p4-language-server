// Entry point of the language server (bundled to dist/server.js). VS Code's
// client starts it as a child process; requests arrive on `connection`.
import { DidChangeConfigurationNotification, ProposedFeatures, TextDocuments, createConnection } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { InitOptions } from '../../../shared/protocol.js';
import { uriToPath } from '../files/index.js';
import { DiagnosticsCollector } from '../workspace/diagnosticsCollector.js';
import { Session } from '../workspace/session.js';
import { readSettings, type RawSettings } from '../workspace/settings.js';
import { CAPABILITIES } from './capabilities.js';
import { registerCustomRequests } from './customRequests.js';
import { DiagnosticsScheduler } from './diagnosticsScheduler.js';
import { registerFeatureHandlers } from './handlers.js';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
let session: Session;
let scheduler: DiagnosticsScheduler;

connection.onInitialize((params) => {
	const init = (params.initializationOptions ?? {}) as InitOptions;
	const log = (message: string): void => connection.console.log(message);
	session = new Session({
		roots: (params.workspaceFolders ?? []).flatMap((f) => uriToPath(f.uri) ?? []),
		...(init.bundledIncludePath ? { bundledIncludePath: init.bundledIncludePath } : {}),
		packFolders: [...(init.bundledPacksPath ? [init.bundledPacksPath] : []), ...(init.extensionPacks ?? [])],
		trusted: init.trusted ?? false,
		log
	});
	scheduler = new DiagnosticsScheduler(connection, session, new DiagnosticsCollector(session, log), () => documents.keys());
	registerFeatureHandlers(connection, session);
	registerCustomRequests(connection, session, () => scheduler.publishAll());
	return { capabilities: CAPABILITIES, serverInfo: { name: 'P4 Language Server' } };
});

connection.onInitialized(() => {
	void connection.client.register(DidChangeConfigurationNotification.type, undefined);
	void refreshSettings();
});

connection.onDidChangeConfiguration(() => void refreshSettings());

async function refreshSettings(): Promise<void> {
	const raw = (await connection.workspace.getConfiguration('p4').then(undefined, () => undefined)) as RawSettings | undefined;
	session.configure(readSettings(raw));
	scheduler.publishAll();
}

documents.onDidChangeContent(({ document }) => {
	session.didChange(document.uri, document.getText());
	scheduler.changed();
});

documents.onDidSave(({ document }) => scheduler.saved(document.uri));

documents.onDidClose(({ document }) => {
	session.didClose(document.uri);
	scheduler.closed(document.uri);
});

connection.onDidChangeWatchedFiles(({ changes }) => {
	const settingsChanged = changes.map((change) => session.fileChangedOnDisk(change.uri)).some(Boolean);
	if (settingsChanged) {
		void refreshSettings();
	} else {
		scheduler.publishAll();
	}
});

documents.listen(connection);
connection.listen();
