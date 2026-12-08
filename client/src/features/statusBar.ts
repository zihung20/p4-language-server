import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import {
	CompilingNotification,
	FileStatusChangedNotification,
	FileStatusRequest,
	type FileStatus
} from '../../../shared/protocol.js';
import { COMMANDS, P4_LANGUAGE } from '../contributions.js';

/** Among left-aligned status bar items, a higher priority sits further left. */
const STATUS_BAR_PRIORITY = 50;

/** "P4: bmv2 ▾" for the open file; an ⓘ marks a file the selected target does not include. */
export class TargetStatusBar implements vscode.Disposable {
	private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, STATUS_BAR_PRIORITY);
	/** Targets the server says are compiling; it reports each start and stop once. */
	private readonly compiling = new Set<string>();
	/** Replies can arrive out of order; only the latest request may update the item. */
	private latestRequest = 0;
	private readonly owned: vscode.Disposable;

	constructor(private readonly client: LanguageClient) {
		this.item.command = COMMANDS.selectTarget;
		this.owned = vscode.Disposable.from(
			this.item,
			client.onNotification(CompilingNotification, ({ target, running }) => this.setCompiling(target, running)),
			client.onNotification(FileStatusChangedNotification, () => void this.refresh()),
			vscode.window.onDidChangeActiveTextEditor(() => void this.refresh())
		);
	}

	/** Never rejects: a failed request leaves the item as it was. */
	async refresh(): Promise<void> {
		const request = ++this.latestRequest;
		const editor = vscode.window.activeTextEditor;
		if (editor?.document.languageId !== P4_LANGUAGE) {
			this.item.hide();
			return;
		}
		const uri = editor.document.uri.toString();
		let status: FileStatus;
		try {
			status = await this.client.sendRequest(FileStatusRequest, { uri });
		} catch (error) {
			this.client.warn('Could not update the P4 status bar item.', error, false);
			return;
		}
		if (request === this.latestRequest) {
			this.show(status);
		}
	}

	dispose(): void {
		this.owned.dispose();
	}

	private show(status: FileStatus): void {
		const compilingTargets = [...this.compiling].join(', ');
		const busy = this.compiling.size > 0 ? ` $(sync~spin) compiling ${compilingTargets}` : '';
		const marker = status.notIncludedBy ? ' $(info)' : '';
		this.item.text = `P4: ${status.label}${marker} ▾${busy}`;
		this.item.tooltip = tooltipFor(status);
		this.item.show();
	}

	private setCompiling(target: string, running: boolean): void {
		if (running) {
			this.compiling.add(target);
		} else {
			this.compiling.delete(target);
		}
		void this.refresh();
	}
}

function tooltipFor(status: FileStatus): string {
	if (status.label === 'standalone') {
		return 'No target includes this file, so it is checked on its own. Click to choose a target.';
	}
	if (status.notIncludedBy) {
		return `Checked under ${status.label}: your selected target, ${status.notIncludedBy}, does not include this file. Click to change.`;
	}
	return `Checked under ${status.label}. Click to change the target.`;
}
