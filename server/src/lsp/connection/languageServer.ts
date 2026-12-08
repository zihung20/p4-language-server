import type { Connection, InitializeParams, InitializeResult, TextDocuments } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { CompilingNotification, type InitOptions } from '../../../../shared/protocol.js';
import { uriToPath } from '../../files/index.js';
import { Session, type SessionOptions } from '../session/session.js';
import { CAPABILITIES } from './capabilities.js';
import { CustomRequests } from './customRequests.js';
import { DiagnosticsPublisher } from './diagnosticsPublisher.js';
import { StandardRequests } from './standardRequests.js';
import { WorkspaceChanges } from './workspaceChanges.js';

const SERVER_INFO = { name: 'P4 Language Server' };

/**
 * The running server: the connection to VS Code, its open documents, and the
 * Session every message goes through. Built on `initialize`, the first moment
 * the workspace folders are known.
 */
export class LanguageServer {
	private readonly session: Session;
	private readonly publisher: DiagnosticsPublisher;

	constructor(
		private readonly connection: Connection,
		private readonly documents: TextDocuments<TextDocument>,
		params: InitializeParams
	) {
		const options = sessionOptions(params, connection);
		this.session = new Session(options);
		this.publisher = new DiagnosticsPublisher(connection, this.session);
	}

	initialize(): InitializeResult {
		new StandardRequests(this.session).register(this.connection);
		new CustomRequests(this.session).register(this.connection);
		new WorkspaceChanges(this.session, this.publisher).register(this.connection, this.documents);
		return { capabilities: CAPABILITIES, serverInfo: SERVER_INFO };
	}
}

/** The Session's options, from `initialize`; what the Session reports goes out on the connection. */
function sessionOptions(params: InitializeParams, connection: Connection): SessionOptions {
	const init: InitOptions = params.initializationOptions ?? {};
	const roots = (params.workspaceFolders ?? []).flatMap((folder) => uriToPath(folder.uri) ?? []);
	const bundledPacks = init.bundledPacksPath ? [init.bundledPacksPath] : [];
	const extensionPacks = init.extensionPacks ?? [];
	return {
		roots,
		packFolders: [...bundledPacks, ...extensionPacks],
		trusted: init.trusted ?? false,
		...(init.target ? { target: init.target } : {}),
		log: (message) => connection.console.log(message),
		compiling: (target, running) => void connection.sendNotification(CompilingNotification, { target, running })
	};
}
