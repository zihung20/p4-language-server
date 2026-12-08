// How long the server takes, per stage and per feature, on a small real program and a
// generated ~20k-line one. `npm run bench` prints the numbers and saves them to
// test/bench/results.json, which the docs show (docs/contributing/performance.md).
import { readFileSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bindUnit, parseUnit } from '../../server/src/analysis/analyzer.js';
import { runChecks } from '../../server/src/analysis/checks/index.js';
import { computeCompletion } from '../../server/src/features/completion/index.js';
import { computeDefinition } from '../../server/src/features/definition.js';
import { toDiagnostics } from '../../server/src/features/diagnostics.js';
import { computeFoldingRanges } from '../../server/src/features/folding.js';
import { computeHover } from '../../server/src/features/hover.js';
import { computeDocumentSymbols } from '../../server/src/features/outline.js';
import { computeReferences } from '../../server/src/features/references.js';
import { computeSemanticTokens } from '../../server/src/features/semanticTokens.js';
import { CORE_RULES, runRules } from '../../server/src/rules/index.js';
import { buildUnit } from '../../server/src/unit/index.js';
import { DiagnosticsCollector } from '../../server/src/workspace/diagnosticsCollector.js';
import { Session } from '../../server/src/workspace/session.js';
import { DEFAULT_SETTINGS } from '../../server/src/workspace/settings.js';
import { BUNDLED, PACKS } from '../helpers/packs.js';
import { positionOf } from '../helpers/session.js';
import { FILES, writeLargeProject } from './workload.js';

/** Keystroke to diagnostics on the large workload must stay under this. */
const BUDGET_MS = 300;

interface Workload {
	readonly name: string;
	readonly folder: string;
	readonly file: string;
	/** Where hover, definition and references are asked, and where completion is asked (after a `.`). */
	readonly symbol: string;
	readonly member: string;
	readonly edit: (text: string, k: number) => string;
}

interface Row {
	readonly group: string;
	readonly step: string;
	readonly ms: number;
}

/** Median of `runs` timings of `fn`. */
function median(runs: number, fn: () => unknown): number {
	const samples = Array.from({ length: runs }, () => {
		const start = performance.now();
		fn();
		return performance.now() - start;
	}).sort((a, b) => a - b);
	return Number(samples[Math.floor(runs / 2)]!.toFixed(2));
}

function openSession(folder: string): { session: Session; collector: DiagnosticsCollector } {
	const session = new Session({ roots: [folder], bundledIncludePath: BUNDLED, packFolders: [PACKS], trusted: false, log: () => undefined });
	session.configure(DEFAULT_SETTINGS);
	return { session, collector: new DiagnosticsCollector(session, () => undefined) };
}

function measure(workload: Workload): Row[] {
	const uri = pathToFileURL(path.join(workload.folder, workload.file)).toString();
	const rows: Row[] = [];
	const add = (group: string, step: string, runs: number, fn: () => unknown): void => void rows.push({ group, step, ms: median(runs, fn) });

	add('start-up', 'scan workspace, first diagnostics', 5, () => openSession(workload.folder).collector.diagnosticsFor(uri));

	const { session, collector } = openSession(workload.folder);
	const analysis = session.analysisFor(uri);
	const unit = analysis.unit;
	const pack = session.packs.get(unit.spec.pack?.id ?? '');
	add('stage', 'lex + preprocess (build unit)', 5, () => buildUnit(unit.spec, session.files));
	add('stage', 'parse', 5, () => parseUnit(unit));
	add('stage', 'bind names and types', 5, () => bindUnit(unit, analysis.program));
	add('stage', 'always-on checks', 5, () => runChecks(analysis, DEFAULT_SETTINGS.diagnostics));
	add('stage', 'pack rules', 5, () =>
		runRules(analysis, [...CORE_RULES, ...(pack?.rules ?? [])], { settings: {}, onError: () => undefined })
	);
	add('stage', 'to LSP diagnostics', 5, () => toDiagnostics(analysis, analysis.problems, uri, 1000));

	const original = session.files.getText(uri) ?? '';
	let k = 0;
	add('edit', 'keystroke → diagnostics', 11, () => {
		session.didChange(uri, workload.edit(original, k++));
		return collector.diagnosticsFor(uri);
	});
	session.didChange(uri, original);

	const at = (needle: string, into: number) => session.locate(uri, positionOf(session, uri, needle, into))!;
	const symbol = at(workload.symbol, 1);
	const member = at(workload.member, workload.member.length);
	add('feature', 'hover', 21, () => computeHover(symbol));
	add('feature', 'completion after `.`', 21, () =>
		computeCompletion(member, { includePaths: session.includeSearchPath(uri, member.analysis) })
	);
	add('feature', 'go to definition', 21, () => computeDefinition(symbol));
	add('feature', 'find references', 21, () => computeReferences(session.allUnits(symbol.analysis), symbol, true));
	add('feature', 'semantic tokens', 11, () => computeSemanticTokens(session.analysisFor(uri), uri));
	add('feature', 'outline', 11, () => computeDocumentSymbols(session.analysisFor(uri), uri));
	add('feature', 'folding', 11, () => computeFoldingRanges(analysis, uri, session.tokensFor(analysis, uri)));
	return rows;
}

const lineCount = (file: string): number => readFileSync(file, 'utf8').split('\n').length;
const largeFolder = path.resolve('out/bench/large');
const largeLines = writeLargeProject(largeFolder);
const workloads: (Workload & { readonly description: string })[] = [
	{
		name: 'example',
		description: `test/fixtures/example/example1.p4, a ${lineCount('test/fixtures/example/example1.p4')}-line v1model program`,
		folder: path.resolve('test/fixtures/example'),
		file: 'example1.p4',
		symbol: 'ipv4_lpm.apply',
		member: 'hdr.ipv4.',
		edit: (text, k) => text.replace('hdr.ipv4.ttl - 1', `hdr.ipv4.ttl - ${k + 2}`)
	},
	{
		name: 'large',
		description: `generated: ${FILES} files, ${largeLines} lines, one v1model entry (test/bench/workload.ts)`,
		folder: largeFolder,
		file: `part${FILES / 2}.p4`,
		symbol: 't3.apply',
		member: 's.h.',
		edit: (text, k) => text.replace('s.m = v + 0;', `s.m = v + ${k + 100};`)
	}
];

const results = workloads.map(({ name, description, ...workload }) => ({ name, description, rows: measure({ name, ...workload }) }));
for (const { name, description, rows } of results) {
	console.log(`\n${name}: ${description}`);
	for (const row of rows) {
		console.log(`  ${row.group.padEnd(9)} ${row.step.padEnd(36)} ${row.ms.toFixed(2).padStart(9)} ms`);
	}
}

const environment = {
	date: new Date().toISOString().slice(0, 10),
	node: process.version,
	cpu: os.cpus()[0]?.model ?? 'unknown',
	os: `${os.type()} ${os.arch()}`
};
writeFileSync('test/bench/results.json', JSON.stringify({ environment, budgetMs: BUDGET_MS, workloads: results }, null, '\t') + '\n');

const keystroke = results.find((r) => r.name === 'large')?.rows.find((r) => r.group === 'edit')?.ms ?? Infinity;
console.log(`\nkeystroke → diagnostics on large: ${keystroke} ms (budget ${BUDGET_MS} ms). Saved test/bench/results.json.`);
process.exit(keystroke <= BUDGET_MS ? 0 : 1);
