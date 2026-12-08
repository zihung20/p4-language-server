import * as path from 'node:path';
import * as vscode from 'vscode';
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from 'vscode-languageclient/node';
import { CompilingNotification, type InitOptions } from '../../shared/protocol.js';
import { registerCommands } from './commands.js';
import { TargetStatusBar } from './statusBar.js';

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const serverModule = context.asAbsolutePath(path.join('dist', 'server.js'));
	const serverOptions: ServerOptions = {
		run: { module: serverModule, transport: TransportKind.ipc },
		debug: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6019'] } }
	};
	const clientOptions: LanguageClientOptions = {
		documentSelector: [{ scheme: 'file', language: 'p4' }],
		synchronize: { fileEvents: vscode.workspace.createFileSystemWatcher('**/{*.p4,p4project.json}') },
		initializationOptions: {
			bundledIncludePath: context.asAbsolutePath('stdlib'),
			bundledPacksPath: context.asAbsolutePath('packs'),
			extensionPacks: packsFromOtherExtensions(),
			trusted: vscode.workspace.isTrusted
		} satisfies InitOptions
	};

	client = new LanguageClient('p4', 'P4 Language Server', serverOptions, clientOptions);
	await client.start();

	const statusBar = new TargetStatusBar(client);
	client.onNotification(CompilingNotification, ({ target, running }) => statusBar.setCompiling(target, running));
	context.subscriptions.push(
		statusBar,
		...registerCommands(client, statusBar),
		vscode.window.onDidChangeActiveTextEditor(() => void statusBar.refresh()),
		vscode.workspace.onDidGrantWorkspaceTrust(() => void vscode.commands.executeCommand('workbench.action.reloadWindow')),
		{ dispose: () => void client?.stop() }
	);
	await statusBar.refresh();
}

/** Folders other extensions declare under `contributes.p4Packs`. */
function packsFromOtherExtensions(): string[] {
	return vscode.extensions.all.flatMap((extension) => {
		const declared = (extension.packageJSON as { contributes?: { p4Packs?: string[] } }).contributes?.p4Packs ?? [];
		return declared.map((folder) => path.join(extension.extensionPath, folder));
	});
}

export async function deactivate(): Promise<void> {
	await client?.stop();
	client = undefined;
}
