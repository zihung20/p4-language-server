import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { SelectTargetRequest, TargetsRequest } from '../../../shared/protocol.js';
import { COMMANDS } from '../contributions.js';
import type { TargetStatusBar } from './statusBar.js';

/** Where the picked target is remembered, per folder; it is a choice of this editor, not part of the project. */
export const TARGET_KEY = 'p4.target';

/** **P4: Select Target**: pick one of the project's targets, then remember it for this folder. */
export function registerSelectTarget(
	client: LanguageClient,
	statusBar: TargetStatusBar,
	state: vscode.Memento
): vscode.Disposable {
	return vscode.commands.registerCommand(COMMANDS.selectTarget, async () => {
		const name = await pickTarget(client);
		if (!name) {
			return;
		}
		await client.sendRequest(SelectTargetRequest, { name });
		await state.update(TARGET_KEY, name);
		await statusBar.refresh();
	});
}

async function pickTarget(client: LanguageClient): Promise<string | undefined> {
	const uri = vscode.window.activeTextEditor?.document.uri.toString();
	const reply = await client.sendRequest(TargetsRequest, { uri });
	const [first] = reply.targets;
	if (!first) {
		void vscode.window.showInformationMessage(
			'No P4 targets found. Open a folder with a main.p4, or add a p4project.json.'
		);
		return undefined;
	}
	if (reply.targets.length === 1) {
		void vscode.window.showInformationMessage(
			`This project has one target, ${first.name}, so there is nothing to choose.`
		);
		return undefined;
	}
	const items = reply.targets.map((target) => ({
		label: target.name,
		description: target.architecture ? `architecture: ${target.architecture}` : '',
		detail: target.entries.join(', '),
		picked: target.name === reply.active
	}));
	const picked = await vscode.window.showQuickPick(items, {
		title: 'P4: Select Target',
		placeHolder: 'Files shared by several targets are shown as this target sees them'
	});
	return picked?.label;
}
