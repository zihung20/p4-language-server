// A minimal LSP client over stdio for scripted checks against dist/server.js.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';
import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
	type Diagnostic,
	type MessageConnection,
	type Position,
	type PublishDiagnosticsParams,
	type TextDocumentIdentifier
} from 'vscode-languageserver-protocol/node';

export interface TestServer {
	readonly connection: MessageConnection;
	readonly diagnostics: Map<string, Diagnostic[]>;
	uriOf(file: string): string;
	open(file: string): string;
	at(file: string, needle: string, into?: number): { textDocument: TextDocumentIdentifier; position: Position };
	request<R = unknown>(method: string, params?: unknown): Promise<R>;
	waitForDiagnostics(file: string, ms?: number): Promise<Diagnostic[]>;
	stop(): Promise<void>;
}

// Scripts and tests run from the repository root (npm sets the working directory).
const ROOT = process.cwd();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts dist/server.js over stdio with `workspace` as the only folder. */
export async function startServer(workspace: string, settings: unknown = {}): Promise<TestServer> {
	const child = spawn(process.execPath, [path.join(ROOT, 'dist/server.js'), '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
	const connection = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
	const diagnostics = new Map<string, Diagnostic[]>();
	connection.onNotification('textDocument/publishDiagnostics', (p: PublishDiagnosticsParams) => {
		diagnostics.set(p.uri, p.diagnostics);
	});
	connection.onRequest('workspace/configuration', (p: { items: unknown[] }) => p.items.map(() => settings));
	connection.onRequest('client/registerCapability', () => null);
	connection.onNotification('window/logMessage', (p: { message: string }) => {
		if (process.env['P4_TRACE']) {
			console.error('[server]', p.message);
		}
	});
	connection.listen();
	const folder = pathToFileURL(workspace).toString();
	await connection.sendRequest('initialize', {
		processId: process.pid,
		rootUri: folder,
		workspaceFolders: [{ uri: folder, name: 'ws' }],
		capabilities: { workspace: { configuration: true } },
		initializationOptions: { bundledIncludePath: path.join(ROOT, 'stdlib'), bundledPacksPath: path.join(ROOT, 'packs'), trusted: true }
	});
	void connection.sendNotification('initialized', {});
	await sleep(300);

	const uriOf = (file: string): string => pathToFileURL(path.join(workspace, file)).toString();
	const read = (file: string): string => readFileSync(path.join(workspace, file), 'utf8');
	return {
		connection,
		diagnostics,
		uriOf,
		open(file) {
			const text = read(file);
			void connection.sendNotification('textDocument/didOpen', { textDocument: { uri: uriOf(file), languageId: 'p4', version: 1, text } });
			return text;
		},
		at(file, needle, into = 1) {
			const text = read(file);
			const index = text.indexOf(needle);
			if (index < 0) {
				throw new Error(`${needle} not in ${file}`);
			}
			const before = text.slice(0, index + into);
			return {
				textDocument: { uri: uriOf(file) },
				position: { line: before.split('\n').length - 1, character: before.length - before.lastIndexOf('\n') - 1 }
			};
		},
		request: <R>(method: string, params?: unknown) => connection.sendRequest<R>(method, params),
		async waitForDiagnostics(file, ms = 1500) {
			const deadline = Date.now() + ms;
			while (!diagnostics.has(uriOf(file)) && Date.now() < deadline) {
				await sleep(50);
			}
			return diagnostics.get(uriOf(file)) ?? [];
		},
		async stop() {
			await connection.sendRequest('shutdown');
			void connection.sendNotification('exit');
			child.kill();
		}
	};
}
