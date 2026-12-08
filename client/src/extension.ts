// Entry point of the extension (bundled to dist/client.js, `main` in package.json).
// VS Code calls `activate` and `deactivate`; everything else runs because of them.
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
	LanguageClient,
	TransportKind,
	type LanguageClientOptions,
	type ServerOptions
} from 'vscode-languageclient/node';
import type { InitOptions } from '../../shared/protocol.js';
import { P4_LANGUAGE } from './contributions.js';
import { InactiveRegions } from './features/inactiveRegions.js';
import { registerInspectCommands } from './features/inspect.js';
import { registerSelectTarget, TARGET_KEY } from './features/selectTarget.js';
import { TargetStatusBar } from './features/statusBar.js';

let client: LanguageClient | undefined;

/** Called by VS Code when a folder with a `.p4` file or `p4project.json` opens (`activationEvents`). */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
	client = await startServer(context);
	await startFeatures(context, client);
}

export async function deactivate(): Promise<void> {
	await client?.stop();
	client = undefined;
}

async function startServer(context: vscode.ExtensionContext): Promise<LanguageClient> {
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
		documentSelector: [{ scheme: 'file', language: P4_LANGUAGE }],
		synchronize: { fileEvents: vscode.workspace.createFileSystemWatcher('**/{*.p4,p4project.json}') },
		initializationOptions: {
			bundledPacksPath: context.asAbsolutePath('packs'),
			extensionPacks: packsFromOtherExtensions(),
			trusted: vscode.workspace.isTrusted,
			target: context.workspaceState.get<string>(TARGET_KEY)
		} satisfies InitOptions
	};
	const languageClient = new LanguageClient('p4', 'P4 Language Server', serverOptions, clientOptions);
	await languageClient.start();
	return languageClient;
}

/** Creates each feature in `features/`; each registers its own listeners and commands. */
async function startFeatures(context: vscode.ExtensionContext, languageClient: LanguageClient): Promise<void> {
	const statusBar = new TargetStatusBar(languageClient);
	context.subscriptions.push(
		statusBar,
		new InactiveRegions(languageClient),
		registerSelectTarget(languageClient, statusBar, context.workspaceState),
		...registerInspectCommands(languageClient),
		// Trust unlocks the compiler and workspace packs, which the server only reads at start-up.
		vscode.workspace.onDidGrantWorkspaceTrust(
			() => void vscode.commands.executeCommand('workbench.action.reloadWindow')
		)
	);
	await statusBar.refresh();
}

/** The part of another extension's `package.json` that adds packs. */
interface PackContributions {
	readonly contributes?: { readonly p4Packs?: readonly string[] };
}

/** Folders other extensions declare under `contributes.p4Packs`. */
function packsFromOtherExtensions(): string[] {
	return vscode.extensions.all.flatMap((extension) => {
		const manifest: PackContributions = extension.packageJSON;
		const declared = manifest.contributes?.p4Packs ?? [];
		return declared.map((folder) => path.join(extension.extensionPath, folder));
	});
}
