import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { InactiveRangesNotification } from '../../../shared/protocol.js';

/** How strongly `#if`-excluded code is dimmed; the C/C++ extension's default. */
const OPACITY = '0.55';

/**
 * Dims the code an `#if` switches off, keeping its colours. The server sends
 * the ranges per file; an editor shown later gets them from this cache.
 */
export class InactiveRegions implements vscode.Disposable {
	private readonly decoration = vscode.window.createTextEditorDecorationType({ opacity: OPACITY });
	private readonly byUri = new Map<string, vscode.Range[]>();
	private readonly owned: vscode.Disposable;

	constructor(client: LanguageClient) {
		this.owned = vscode.Disposable.from(
			this.decoration,
			client.onNotification(InactiveRangesNotification, ({ uri, ranges }) => {
				const editorRanges = ranges.map((range) => client.protocol2CodeConverter.asRange(range));
				this.set(uri, editorRanges);
			}),
			vscode.window.onDidChangeVisibleTextEditors(() => this.showAll())
		);
	}

	dispose(): void {
		this.owned.dispose();
	}

	private set(uri: string, ranges: vscode.Range[]): void {
		this.byUri.set(uri, ranges);
		this.showAll();
	}

	private showAll(): void {
		for (const editor of vscode.window.visibleTextEditors) {
			editor.setDecorations(this.decoration, this.byUri.get(editor.document.uri.toString()) ?? []);
		}
	}
}
