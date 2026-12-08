import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { FlattenedUnitRequest, IncludeChainRequest, SymbolAtCursorRequest } from '../../../shared/protocol.js';
import { COMMANDS, P4_LANGUAGE } from '../contributions.js';

/** The **P4: Show …** commands, for seeing what the server sees when an answer looks wrong. */
export function registerInspectCommands(client: LanguageClient): vscode.Disposable[] {
	const commands: Record<string, () => Promise<void> | void> = {
		[COMMANDS.showIncludeChain]: () => showIncludeChain(client),
		[COMMANDS.showFlattenedUnit]: () => showFlattenedUnit(client),
		[COMMANDS.showSymbolAtCursor]: () => showSymbolAtCursor(client),
		[COMMANDS.showServerLog]: () => client.outputChannel.show()
	};
	return Object.entries(commands).map(([id, run]) => vscode.commands.registerCommand(id, run));
}

async function showIncludeChain(client: LanguageClient): Promise<void> {
	const uri = activeUri();
	if (!uri) {
		return;
	}
	const chain = await client.sendRequest(IncludeChainRequest, { uri });
	const indentedByDepth = chain.map((file, depth) => `${'  '.repeat(depth)}${file}`);
	await showText(indentedByDepth.join('\n'), 'plaintext');
}

async function showFlattenedUnit(client: LanguageClient): Promise<void> {
	const uri = activeUri();
	if (!uri) {
		return;
	}
	const unitText = await client.sendRequest(FlattenedUnitRequest, { uri });
	await showText(unitText, P4_LANGUAGE);
}

async function showSymbolAtCursor(client: LanguageClient): Promise<void> {
	const editor = vscode.window.activeTextEditor;
	if (!editor) {
		return;
	}
	const { line, character } = editor.selection.active;
	const uri = editor.document.uri.toString();
	const description = await client.sendRequest(SymbolAtCursorRequest, { uri, position: { line, character } });
	await showText(description, 'plaintext');
}

function activeUri(): string | undefined {
	return vscode.window.activeTextEditor?.document.uri.toString();
}

async function showText(content: string, language: string): Promise<void> {
	const document = await vscode.workspace.openTextDocument({ content, language });
	await vscode.window.showTextDocument(document, { preview: true });
}
