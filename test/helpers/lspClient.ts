import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';
import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
	type Diagnostic,
	type MessageConnection,
	type PublishDiagnosticsParams,
	type TextDocumentPositionParams
} from 'vscode-languageserver-protocol/node';
import { positionOf } from './position.js';

export interface TestServer {
	readonly connection: MessageConnection;
	readonly diagnostics: Map<string, Diagnostic[]>;
	uriOf(file: string): string;
	/** Settles when the server process ends, by `stop` or a crash. */
	readonly exited: Promise<unknown>;
	open(file: string): string;
	/** Replaces the text of an open file. */
	change(file: string, version: number, text: string): Promise<void>;
	at(file: string, needle: string, into?: number): TextDocumentPositionParams;
	request<R = unknown>(method: string, params?: unknown): Promise<R>;
	/** Settles when the server next publishes the file's diagnostics. */
	nextDiagnostics(file: string): Promise<unknown>;
	waitForDiagnostics(file: string, ms?: number): Promise<Diagnostic[]>;
	stop(): Promise<void>;
}

// Scripts and tests run from the repository root (npm sets the working directory).
const ROOT = process.cwd();
/** How long `stop` waits for the server to end by itself. */
const STOP_MS = 2000;

/** Starts dist/server.js over stdio with `workspace` as the only folder, and waits until it has read its settings. */
export async function startServer(
	workspace: string,
	settings: unknown = {},
	executable = process.execPath
): Promise<TestServer> {
	const child = spawn(executable, [path.join(ROOT, 'dist/server.js'), '--stdio'], {
		stdio: ['pipe', 'pipe', 'inherit'],
		// Makes VS Code's own executable behave as Node; Node ignores it.
		env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
	});
	const connection = createMessageConnection(
		new StreamMessageReader(child.stdout),
		new StreamMessageWriter(child.stdin)
	);
	const exited = once(child, 'exit');
	const diagnostics = new Map<string, Diagnostic[]>();
	const published = new EventEmitter();
	connection.onNotification('textDocument/publishDiagnostics', (p: PublishDiagnosticsParams) => {
		diagnostics.set(p.uri, p.diagnostics);
		published.emit(p.uri);
	});
	// The server asks for settings once `initialized` arrives; until then it has none to analyse with.
	const configured = Promise.withResolvers<void>();
	connection.onRequest('workspace/configuration', (p: { items: unknown[] }) => {
		configured.resolve();
		return p.items.map(() => settings);
	});
	connection.onRequest('client/registerCapability', () => null);
	connection.onNotification('window/logMessage', (p: { message: string }) => {
		if (process.env['P4_TRACE']) {
			console.error('[server]', p.message);
		}
	});
	connection.listen();
	const folder = pathToFileURL(workspace).toString();
	const initialize = connection.sendRequest('initialize', {
		processId: process.pid,
		rootUri: folder,
		workspaceFolders: [{ uri: folder, name: 'ws' }],
		capabilities: { workspace: { configuration: true } },
		initializationOptions: { bundledPacksPath: path.join(ROOT, 'packs'), trusted: true }
	});
	const died = exited.then(() => {
		throw new Error('The server exited while starting.');
	});
	await Promise.race([initialize, died]);
	void connection.sendNotification('initialized', {});
	await Promise.race([configured.promise, died]);
	// `stop` ends the server too, which is no error.
	died.catch(() => undefined);

	const uriOf = (file: string): string => pathToFileURL(path.join(workspace, file)).toString();
	const read = (file: string): string => readFileSync(path.join(workspace, file), 'utf8');
	return {
		connection,
		diagnostics,
		uriOf,
		exited,
		open(file) {
			const text = read(file);
			void connection.sendNotification('textDocument/didOpen', {
				textDocument: { uri: uriOf(file), languageId: 'p4', version: 1, text }
			});
			return text;
		},
		change: (file, version, text) =>
			connection.sendNotification('textDocument/didChange', {
				textDocument: { uri: uriOf(file), version },
				contentChanges: [{ text }]
			}),
		nextDiagnostics: (file) => once(published, uriOf(file)),
		at(file, needle, into = 0) {
			return { textDocument: { uri: uriOf(file) }, position: positionOf(read(file), needle, into) };
		},
		request: <R>(method: string, params?: unknown) => connection.sendRequest<R>(method, params),
		async waitForDiagnostics(file, ms = 1500) {
			const deadline = Date.now() + ms;
			while (!diagnostics.has(uriOf(file))) {
				if (Date.now() > deadline) {
					throw new Error(`No diagnostics for ${file} within ${ms} ms`);
				}
				await sleep(50);
			}
			return diagnostics.get(uriOf(file))!;
		},
		async stop() {
			const ask = async (): Promise<void> => {
				await connection.sendRequest('shutdown');
				await connection.sendNotification('exit');
			};
			// A server that crashed or is stuck cannot be asked; it is killed below.
			ask().catch(() => undefined);
			await Promise.race([exited, sleep(STOP_MS, undefined, { ref: false })]);
			child.kill('SIGKILL');
			connection.dispose();
		}
	};
}
