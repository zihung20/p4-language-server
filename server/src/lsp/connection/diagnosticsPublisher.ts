import type { Connection } from 'vscode-languageserver';
import { FileStatusChangedNotification, InactiveRangesNotification } from '../../../../shared/protocol.js';
import { computeInactiveRanges } from '../../features/inactiveRanges.js';
import type { Session } from '../session/session.js';

/** The parts of the LSP connection the publisher uses, so a test can pass one that records them. */
export interface DiagnosticsChannel {
	readonly sendDiagnostics: Connection['sendDiagnostics'];
	readonly sendNotification: Connection['sendNotification'];
	readonly console: Pick<Connection['console'], 'log' | 'error'>;
}

const TYPING_DEBOUNCE_MS = 150;
const SAVE_DEBOUNCE_MS = 500;

/** Sends the Session's diagnostics when typing pauses, and compiles once saves stop. */
export class DiagnosticsPublisher {
	private typingTimer: NodeJS.Timeout | undefined;
	private readonly saveTimers = new Map<string, NodeJS.Timeout>();

	constructor(
		private readonly connection: DiagnosticsChannel,
		private readonly session: Session
	) {}

	publishSoon(): void {
		clearTimeout(this.typingTimer);
		this.typingTimer = setTimeout(() => this.publishAll(), TYPING_DEBOUNCE_MS);
	}

	compileSoon(uri: string): void {
		clearTimeout(this.saveTimers.get(uri));
		const timer = setTimeout(() => void this.compileThenPublish(uri), SAVE_DEBOUNCE_MS);
		this.saveTimers.set(uri, timer);
	}

	/** Closing drops unsaved edits, which can change the errors of the files still open. */
	clear(uri: string): void {
		this.connection.sendDiagnostics({ uri, diagnostics: [] });
		void this.connection.sendNotification(InactiveRangesNotification, { uri, ranges: [] });
		this.publishSoon();
	}

	/** Every open file, since an edit can change the errors of every file that includes the edited one. */
	publishAll(): void {
		for (const uri of this.session.openFiles()) {
			this.publish(uri);
		}
		void this.connection.sendNotification(FileStatusChangedNotification);
	}

	private sendErrorsAndInactiveCode(uri: string): void {
		const diagnostics = this.session.diagnosticsFor(uri);
		this.connection.sendDiagnostics({ uri, diagnostics });
		const ranges = computeInactiveRanges(this.session.analysisFor(uri), uri);
		void this.connection.sendNotification(InactiveRangesNotification, { uri, ranges });
	}

	/** One file failing must not stop the others. */
	private publish(uri: string): void {
		const started = Date.now();
		try {
			this.sendErrorsAndInactiveCode(uri);
		} catch (error) {
			this.connection.console.error(`diagnostics for ${uri} failed: ${String(error)}`);
		}
		if (this.session.settings.logTimings) {
			this.connection.console.log(`diagnostics ${uri}: ${Date.now() - started} ms`);
		}
	}

	/** Nothing awaits this timer callback, so it logs its own errors: an unhandled rejection would stop the server. */
	private async compileThenPublish(uri: string): Promise<void> {
		this.saveTimers.delete(uri);
		try {
			await this.session.compile(uri);
			this.publishAll();
		} catch (error) {
			this.connection.console.error(`compiling after saving ${uri} failed: ${String(error)}`);
		}
	}
}
