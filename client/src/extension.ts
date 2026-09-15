import * as path from 'node:path';
import * as vscode from 'vscode';
import {
	LanguageClient,
	LanguageClientOptions,
	ServerOptions,
	TransportKind
} from 'vscode-languageclient/node';

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const serverModule = context.asAbsolutePath(path.join('dist', 'server.js'));

	const serverOptions: ServerOptions = {
		run: { module: serverModule, transport: TransportKind.ipc },
		debug: {
			module: serverModule,
			transport: TransportKind.ipc,
			options: { execArgv: ['--nolazy', '--inspect=6019'] }
		}
	};

	const clientOptions: LanguageClientOptions = {
		documentSelector: [{ scheme: 'file', language: 'p4' }],
		synchronize: {
			fileEvents: vscode.workspace.createFileSystemWatcher('**/*.p4')
		},
		initializationOptions: {
			// The vendored p4lang/p4c standard library, shipped inside the extension.
			bundledIncludePath: context.asAbsolutePath('p4include')
		}
	};

	client = new LanguageClient('p4', 'P4 Language Server', serverOptions, clientOptions);
	await client.start();
	context.subscriptions.push({ dispose: () => void client?.stop() });
}

export async function deactivate(): Promise<void> {
	await client?.stop();
	client = undefined;
}
