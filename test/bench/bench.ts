// How long a user waits as a program or a folder grows, and which stage of the server the time goes to.
// `npm run bench` prints the numbers and saves them to test/bench/results.json, which the docs show.
import { writeFileSync } from 'node:fs';
import * as os from 'node:os';
import type { Measured, Results, Waits } from './results.js';
import { measureStages } from './stages.js';
import { measureWaits } from './waits.js';
import { writeProgram, writeProjects, type Workspace } from './workload.js';

const BUDGET_MS = 500;
const BUDGET_LINES = 20_000;

const BYTES_PER_GB = 1024 ** 3;

const PROGRAM_LINES = [1_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000];
const PROJECTS = [1, 10, 100, 300, 1_000];

/** One growing thing, at each size. */
async function grow(unit: string, sizes: readonly number[], write: (size: number) => Workspace): Promise<Measured[]> {
	const measured: Measured[] = [];
	for (const size of sizes) {
		const waits = await measureWaits(write(size));
		console.log(`${size} ${unit}: ${format(waits)}`);
		measured.push({ size, waits });
	}
	return measured;
}

function format({ startupMs, editMs }: Waits): string {
	return `startup ${startupMs} ms, edit ${editMs} ms`;
}

const stages = measureStages(writeProgram(BUDGET_LINES));
console.log(`${BUDGET_LINES} lines: ${stages.map(({ name, ms }) => `${name} ${ms} ms`).join(', ')}`);
// `--stages` is for profiling: a server process would not be in the profile.
if (!process.argv.includes('--stages')) {
	await measureAndSave();
}

async function measureAndSave(): Promise<void> {
	const programs = await grow('lines in one program', PROGRAM_LINES, writeProgram);
	const projects = await grow('projects in one folder', PROJECTS, writeProjects);

	const environment = {
		date: new Date().toISOString().slice(0, 10),
		node: process.version,
		cpu: os.cpus()[0]?.model ?? 'unknown',
		memory: `${Math.round(os.totalmem() / BYTES_PER_GB)} GB`
	};
	const results: Results = {
		environment,
		budgetMs: BUDGET_MS,
		budgetLines: BUDGET_LINES,
		stages,
		programs,
		projects
	};
	writeFileSync('test/bench/results.json', JSON.stringify(results, null, '\t') + '\n');

	const editMs = programs.find(({ size }) => size === BUDGET_LINES)?.waits.editMs ?? Infinity;
	console.log(
		`\nErrors after ${editMs} ms at ${BUDGET_LINES} lines (budget ${BUDGET_MS} ms). Saved test/bench/results.json.`
	);
	process.exitCode = editMs <= BUDGET_MS ? 0 : 1;
}
