// How long a user waits, timed from the editor's side of a real server process (dist/server.js).
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer, type TestServer } from '../helpers/lspClient.js';
import { median } from './median.js';
import type { Waits } from './results.js';
import { Typist } from './typing.js';
import type { Workspace } from './workload.js';

const SERVER_RUNS = 3;
const EDITS_PER_RUN = 3;
const SETTLE_MS = 1000;
/** Past this the server is stuck: even the largest program finishes sooner. */
const STUCK_MS = 120_000;
/** VS Code runs the server on the Node inside it, which uses less memory than a separately installed one. */
const vscode = downloadAndUnzipVSCode('stable');

/** The median of a few server runs. */
export async function measureWaits(workspace: Workspace): Promise<Waits> {
	const runs: Waits[] = [];
	for (let i = 0; i < SERVER_RUNS; i++) {
		runs.push(await measureRun(workspace));
	}
	const middle = (wait: (run: Waits) => number): number => Math.round(median(runs.map(wait)));
	return {
		startupMs: middle((run) => run.startupMs),
		editMs: middle((run) => run.editMs)
	};
}

async function measureRun(workspace: Workspace): Promise<Waits> {
	const start = performance.now();
	const server = await startServer(workspace.folder, {}, await vscode);
	const crashed = server.exited.then(() => {
		throw new Error('The server crashed.');
	});
	const stuck = sleep(STUCK_MS, undefined, { ref: false }).then(() => {
		throw new Error('The server stopped answering. P4_TRACE=1 shows its log, if the computer was not asleep.');
	});
	const measured = measureServer(server, workspace, start);
	return Promise.race([measured, crashed, stuck]).finally(() => server.stop());
}

async function measureServer(server: TestServer, workspace: Workspace, start: number): Promise<Waits> {
	const { file } = workspace;
	const firstErrors = server.nextDiagnostics(file);
	const original = server.open(file);
	await firstErrors;
	const startupMs = performance.now() - start;
	await sleep(SETTLE_MS);

	const typist = new Typist(server, workspace, original);
	const edits: number[] = [];
	for (let edit = 0; edit < EDITS_PER_RUN; edit++) {
		edits.push(await typist.typeStatement());
		await typist.undo();
		await sleep(SETTLE_MS);
	}
	return { startupMs, editMs: median(edits) };
}
