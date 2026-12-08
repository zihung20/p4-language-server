// Tiered conformance against p4c's own test programs: parse, resolve, reject.
// Run `npm run fetch:p4c` once, then `npm run test:conformance`.
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Analyzer, type Analysis } from '../../server/src/analysis/analyzer.js';
import { FileStore } from '../../server/src/files/index.js';
import { PackRegistry } from '../../server/src/packs/index.js';
import { BUILTIN_PACK_RULES } from '../../server/src/rules/index.js';
import { analyzeText } from '../helpers/analyze.js';

const P4C = path.resolve('.cache/p4c/testdata');
if (!existsSync(P4C)) {
	throw new Error('The p4c test corpus is missing; run `npm run fetch:p4c` first.');
}
const KNOWN = path.resolve('test/conformance/known-failures.json');
const RESOLVE_INCLUDES = new Set(['core.p4', 'v1model.p4', 'tna.p4', 't2na.p4']);
type Tier = 'parse' | 'resolve' | 'reject';

const packs = new PackRegistry([path.resolve('packs')], { builtinRules: BUILTIN_PACK_RULES, allowCode: false });

function analyse(file: string): Analysis {
	const store = new FileStore({ userPaths: [path.join(P4C, 'p4_16_samples')], bundledPath: path.resolve('stdlib') });
	const text = readFileSync(file, 'utf8');
	const pack = packs.detect(includesOf(text));
	return analyzeText(new Analyzer(store), pathToFileURL(file).toString(), text, pack);
}

function includesOf(text: string): string[] {
	return [...text.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)].map((m) => path.basename(m[1]!));
}

function errorsIn(analysis: Analysis): string[] {
	return analysis.problems.filter((d) => d.severity === 'error').map((d) => d.message);
}

function samples(dir: string): string[] {
	return readdirSync(path.join(P4C, dir))
		.filter((f) => f.endsWith('.p4'))
		.sort()
		.map((f) => path.join(P4C, dir, f))
		.filter((f) => existsSync(f));
}

function run(): Record<Tier, string[]> {
	const failures: Record<Tier, string[]> = { parse: [], resolve: [], reject: [] };
	let rejectCaught = 0;
	const errorSamples = samples('p4_16_errors');
	for (const file of samples('p4_16_samples')) {
		const name = path.basename(file);
		const analysis = analyse(file);
		if (analysis.parseErrors.length > 0) {
			failures.parse.push(name);
		}
		const onlyResolvable = includesOf(readFileSync(file, 'utf8')).every((i) => RESOLVE_INCLUDES.has(i));
		if (onlyResolvable && !/-bmv2-error|_error/.test(name) && errorsIn(analysis).length > 0) {
			failures.resolve.push(name);
		}
	}
	for (const file of errorSamples) {
		if (errorsIn(analyse(file)).length > 0) {
			rejectCaught++;
		} else {
			failures.reject.push(path.basename(file));
		}
	}
	const total = samples('p4_16_samples').length;
	console.log(`parse:   ${total - failures.parse.length}/${total} samples parse`);
	console.log(`resolve: ${failures.resolve.length} samples with false errors`);
	console.log(
		`reject:  ${rejectCaught}/${errorSamples.length} error samples flagged (${Math.round((100 * rejectCaught) / errorSamples.length)}%)`
	);
	return failures;
}

function main(): void {
	if (!existsSync(P4C)) {
		console.error('p4c test data missing; run `npm run fetch:p4c` first.');
		process.exit(2);
	}
	const failures = run();
	if (process.argv.includes('--update')) {
		writeFileSync(KNOWN, JSON.stringify(failures, null, '\t') + '\n');
		console.log(`Wrote ${KNOWN}.`);
		return;
	}
	const known = existsSync(KNOWN)
		? (JSON.parse(readFileSync(KNOWN, 'utf8')) as Record<Tier, string[]>)
		: { parse: [], resolve: [], reject: [] };
	let newFailures = 0;
	for (const tier of ['parse', 'resolve', 'reject'] as const) {
		const allowed = new Set(known[tier]);
		const fresh = failures[tier].filter((n) => !allowed.has(n));
		const fixed = known[tier].filter((n) => !failures[tier].includes(n));
		for (const n of fresh) {
			console.log(`NEW ${tier} failure: ${n}`);
		}
		if (fixed.length > 0) {
			console.log(`${fixed.length} ${tier} sample(s) now pass; shrink the list with --update.`);
		}
		newFailures += fresh.length;
	}
	process.exit(newFailures > 0 ? 1 : 0);
}

if (process.argv.includes('--explain')) {
	explain();
} else {
	main();
}

export function explain(): void {
	const counts = new Map<string, number>();
	for (const file of samples('p4_16_samples')) {
		const analysis = analyse(file);
		const onlyResolvable = includesOf(readFileSync(file, 'utf8')).every((i) => RESOLVE_INCLUDES.has(i));
		const messages =
			analysis.parseErrors.length > 0 ? analysis.parseErrors.map((e) => `PARSE ${e.message}`) : onlyResolvable ? errorsIn(analysis) : [];
		for (const m of new Set(messages.map((x) => x.replace(/`[^`]*`/g, '`_`')))) {
			counts.set(m, (counts.get(m) ?? 0) + 1);
		}
	}
	for (const [m, n] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
		console.log(n, m);
	}
	const want = process.argv[process.argv.indexOf('--explain') + 1];
	if (!want) {
		return;
	}
	for (const file of samples('p4_16_samples')) {
		const analysis = analyse(file);
		const all = analysis.problems.filter((d) => d.severity === 'error' && d.code !== 'preprocessor');
		for (const d of all.filter((x) => x.message.includes(want)).slice(0, 1)) {
			const loc = analysis.map.toLocation(d.span);
			console.log(
				`${path.basename(file)}:${(loc?.range.start.line ?? 0) + 1}: ${d.message} | ${analysis.unit.text.slice(d.span.start - 30, d.span.end + 20).replace(/\n/g, '⏎')}`
			);
		}
	}
}
