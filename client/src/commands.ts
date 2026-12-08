import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import {
	FlattenedUnitRequest,
	IncludeChainRequest,
	SelectTargetRequest,
	SymbolAtCursorRequest,
	TargetsRequest
} from '../../shared/protocol.js';
import type { TargetStatusBar } from './statusBar.js';

export function registerCommands(client: LanguageClient, statusBar: TargetStatusBar): vscode.Disposable[] {
	const uri = (): string | undefined => vscode.window.activeTextEditor?.document.uri.toString();
	return [
		vscode.commands.registerCommand('p4.selectTarget', async () => {
			const reply = await client.sendRequest(TargetsRequest, { uri: uri() });
			if (reply.targets.length === 0) {
				void vscode.window.showInformationMessage('No P4 targets found. Open a folder with a main.p4, or add a p4project.json.');
				return;
			}
			const picked = await vscode.window.showQuickPick(
				reply.targets.map((t) => ({
					label: t.name,
					description: t.pack ?? '',
					detail: t.entries.join(', '),
					picked: t.name === reply.active
				})),
				{ title: 'P4: Select Target' }
			);
			if (!picked) {
				return;
			}
			// Switch now, then persist; the server skips reloading when only `p4.target` changes.
			await client.sendRequest(SelectTargetRequest, { name: picked.label });
			await vscode.workspace.getConfiguration('p4').update('target', picked.label, vscode.ConfigurationTarget.Workspace);
			await statusBar.refresh();
		}),
		vscode.commands.registerCommand('p4.showIncludeChain', async () => {
			const current = uri();
			if (!current) {
				return;
			}
			const chain = await client.sendRequest(IncludeChainRequest, { uri: current });
			await showText(chain.map((file, depth) => `${'  '.repeat(depth)}${file}`).join('\n'), 'plaintext');
		}),
		vscode.commands.registerCommand('p4.showFlattenedUnit', async () => {
			const current = uri();
			if (current) {
				await showText(await client.sendRequest(FlattenedUnitRequest, { uri: current }), 'p4');
			}
		}),
		vscode.commands.registerCommand('p4.showSymbolAtCursor', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				return;
			}
			const position = { line: editor.selection.active.line, character: editor.selection.active.character };
			await showText(await client.sendRequest(SymbolAtCursorRequest, { uri: editor.document.uri.toString(), position }), 'plaintext');
		}),
		vscode.commands.registerCommand('p4.showServerLog', () => client.outputChannel.show())
	];
}

async function showText(content: string, language: string): Promise<void> {
	const document = await vscode.workspace.openTextDocument({ content, language });
	await vscode.window.showTextDocument(document, { preview: true });
}
