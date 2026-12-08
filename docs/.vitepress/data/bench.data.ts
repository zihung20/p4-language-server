import { readFileSync } from 'node:fs';
import { defineLoader } from 'vitepress';
import type { Measured, Results, Stage } from '../../../test/bench/results.ts';
import type { Row } from './source.data.ts';

// The numbers of the last `npm run bench`, rounded for the pages that show them.
const RESULTS = new URL('../../../test/bench/results.json', import.meta.url);
const MS_PER_SECOND = 1000;
const SMALL_LINES = 1_000;
const LARGE_LINES = 50_000;
const HUGE_LINES = 100_000;
const EXAMPLE_LINES = [SMALL_LINES, LARGE_LINES, HUGE_LINES];
const EXAMPLE_PROJECTS = 100;

const STAGE_CODE: Readonly<Record<string, string>> = {
	'lex and preprocess': '`frontend/syntax/unit/`',
	parse: '`frontend/syntax/parser/`',
	'bind names and types': '`frontend/semantics/binder/`',
	checks: '`frontend/semantics/checks/`',
	rules: '`frontend/semantics/checks/rules/`'
};

export interface Bench {
	readonly cpu: string;
	readonly memory: string;
	readonly date: string;
	readonly budgetMs: number;
	readonly budgetLines: string;
	/** A few rough waits for the user guide. */
	readonly examples: Row[];
	/** The largest program measured. */
	readonly mostLines: string;
	readonly programs: Row[];
	readonly projects: Row[];
	readonly stages: Row[];
}

declare const data: Bench;
export { data };

const NUMBER = new Intl.NumberFormat('en');
const PERCENT = new Intl.NumberFormat('en', { style: 'percent' });
const ROUGH = new Intl.NumberFormat('en', { maximumSignificantDigits: 1 });
const seconds = (ms: number): string => `${ROUGH.format(ms / MS_PER_SECOND)} s`;
const milliseconds = (ms: number): string => `${NUMBER.format(ms)} ms`;

function exampleRow(unit: string, measured: readonly Measured[], size: number): Row {
	const waits = measured.find((one) => one.size === size)?.waits;
	if (!waits) {
		throw new Error(`test/bench/results.json has no waits for ${size} ${unit}.`);
	}
	return {
		folder: `${NUMBER.format(size)} ${unit}`,
		'first errors after startup': seconds(waits.startupMs),
		'errors after an edit': seconds(waits.editMs)
	};
}

function waitRow(sizeColumn: string, { size, waits }: Measured): Row {
	return {
		[sizeColumn]: NUMBER.format(size),
		startup: milliseconds(waits.startupMs),
		edit: milliseconds(waits.editMs)
	};
}

function stageRows(stages: readonly Stage[]): Row[] {
	const totalMs = stages.reduce((sum, { ms }) => sum + ms, 0);
	return stages.map(({ name, ms }) => ({
		stage: name,
		time: milliseconds(Math.round(ms)),
		share: PERCENT.format(ms / totalMs),
		code: STAGE_CODE[name] ?? ''
	}));
}

export default defineLoader({
	watch: ['../../../test/bench/results.json'],
	load(): Bench {
		const results: Results = JSON.parse(readFileSync(RESULTS, 'utf8'));
		const { environment, budgetMs, budgetLines, programs, projects, stages } = results;
		return {
			cpu: environment.cpu,
			memory: environment.memory,
			date: environment.date,
			budgetMs,
			budgetLines: `${NUMBER.format(budgetLines)} lines`,
			examples: [
				...EXAMPLE_LINES.map((size) => exampleRow('lines of code', programs, size)),
				exampleRow('small projects', projects, EXAMPLE_PROJECTS)
			],
			mostLines: `${NUMBER.format(programs.at(-1)?.size ?? 0)} lines`,
			programs: programs.map((measured) => waitRow('lines', measured)),
			projects: projects.map((measured) => waitRow('projects', measured)),
			stages: stageRows(stages)
		};
	}
});
