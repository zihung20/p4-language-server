// A user typing a statement: keys that arrive while the server is still busy, with the requests VS Code sends.
import { setTimeout as sleep } from 'node:timers/promises';
import { CancellationTokenSource, type Diagnostic } from 'vscode-languageserver-protocol/node';
import type { TestServer } from '../helpers/lspClient.js';
import { positionOf } from '../helpers/position.js';
import type { Workspace } from './workload.js';

const KEY_MS = 80;
/** The keys after which VS Code asks for completion, among those the workloads type. */
const COMPLETION_KEYS = ['.', ' '];

export class Typist {
	private version = 1;
	private completion = new CancellationTokenSource();

	constructor(
		private readonly server: TestServer,
		private readonly workspace: Workspace,
		private readonly original: string
	) {}

	/** Types the workspace's statement; returns the wait from its last key to the errors of the finished text. */
	async typeStatement(): Promise<number> {
		const { statement } = this.workspace;
		const finished = this.errorsOfFinishedText();
		for (let length = 1; length <= statement.length; length++) {
			await sleep(KEY_MS);
			await this.press(statement.slice(0, length));
		}
		const lastKey = performance.now();
		this.requestColours();
		await finished;
		return performance.now() - lastKey;
	}

	async undo(): Promise<void> {
		const errors = this.server.nextDiagnostics(this.workspace.file);
		await this.change(this.original);
		await errors;
	}

	private async press(typed: string): Promise<void> {
		const { file, editAfter } = this.workspace;
		const beforeCursor = editAfter + typed;
		const text = this.original.replace(editAfter, beforeCursor);
		await this.change(text);
		if (!COMPLETION_KEYS.includes(typed.slice(-1))) {
			return;
		}
		this.completion.cancel();
		this.completion = new CancellationTokenSource();
		const textDocument = { uri: this.server.uriOf(file) };
		const position = positionOf(text, beforeCursor, beforeCursor.length);
		this.send('textDocument/completion', { textDocument, position });
	}

	private requestColours(): void {
		const textDocument = { uri: this.server.uriOf(this.workspace.file) };
		this.send('textDocument/semanticTokens/full', { textDocument });
		this.send('textDocument/foldingRange', { textDocument });
	}

	/** The answer is not needed, and a cancelled request has none. */
	private send(method: string, params: object): void {
		this.server.connection.sendRequest(method, params, this.completion.token).catch(() => undefined);
	}

	private change(text: string): Promise<void> {
		this.version++;
		return this.server.change(this.workspace.file, this.version, text);
	}

	/** The finished statement has an unknown name and no syntax error, unlike the text at any earlier key. */
	private async errorsOfFinishedText(): Promise<void> {
		const { file, unknownName } = this.workspace;
		const isFinished = (errors: readonly Diagnostic[]): boolean =>
			errors.some(({ message }) => typeof message === 'string' && message.includes(`\`${unknownName}\``)) &&
			errors.every(({ code }) => code !== 'syntax');
		do {
			await this.server.nextDiagnostics(file);
		} while (!isFinished(this.server.diagnostics.get(this.server.uriOf(file)) ?? []));
	}
}
