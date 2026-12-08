import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { FileStatusRequest, type FileStatus } from '../../shared/protocol.js';

/** "P4: bmv2 ▾" for the open file; an ⓘ marks a file the selected target does not include. */
export class TargetStatusBar implements vscode.Disposable {
	private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
	private compiling = new Set<string>();

	constructor(private readonly client: LanguageClient) {
		this.item.command = 'p4.selectTarget';
	}

	setCompiling(target: string, running: boolean): void {
		if (running) {
			this.compiling.add(target);
		} else {
			this.compiling.delete(target);
		}
		void this.refresh();
	}

	async refresh(): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (editor?.document.languageId !== 'p4') {
			this.item.hide();
			return;
		}
		const status = await this.client.sendRequest(FileStatusRequest, { uri: editor.document.uri.toString() });
		const busy = this.compiling.size > 0 ? ` $(sync~spin) compiling ${[...this.compiling].join(', ')}` : '';
		const borrowed = status.selected ? ' $(info)' : '';
		this.item.text = `P4: ${status.label}${borrowed} ▾${busy}`;
		this.item.tooltip = tooltipFor(status);
		this.item.show();
	}

	dispose(): void {
		this.item.dispose();
	}
}

function tooltipFor(status: FileStatus): string {
	if (status.label === 'standalone') {
		return 'No target includes this file, so it is checked on its own. Click to choose a target.';
	}
	if (status.selected) {
		return `Checked under ${status.label}: your selected target, ${status.selected}, does not include this file. Click to change.`;
	}
	return `Checked under ${status.label}. Click to change the target.`;
}
