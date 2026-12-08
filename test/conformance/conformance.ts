// Tiered conformance against p4c's own test programs: parse, resolve, reject.
// `npm run test:conformance` fetches the corpus first; add `-- --update` to rewrite known-failures.json.
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Analysis } from '../../server/src/frontend/index.js';
import { PackRegistry } from '../../server/src/targets/packs/index.js';
import { analyzeSource, errorsOf } from '../helpers/analyze.js';
import { TIERS, type KnownFailures } from './knownFailures.js';

const P4C = path.resolve('.cache/p4c/testdata');
const KNOWN = path.resolve('test/conformance/known-failures.json');
const RESOLVE_INCLUDES = new Set(['core.p4', 'v1model.p4', 'tna.p4', 't2na.p4']);

const packs = new PackRegistry([path.resolve('packs')], { allowCode: false });

interface Sample {
	readonly name: string;
	readonly analysis: Analysis;
	/** Includes only headers we ship, so any error we report is a false one. */
	readonly onlyResolvable: boolean;
}

function analyse(file: string): Sample {
	const text = readFileSync(file, 'utf8');
	const includes = [...text.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)].map((m) => m[1]!);
	const analysis = analyzeSource(text, {
		uri: pathToFileURL(file).toString(),
		pack: packs.detect(includes),
		includePaths: [path.join(P4C, 'p4_16_samples')]
	});
	return {
		name: path.basename(file),
		analysis,
		onlyResolvable: includes.every((i) => RESOLVE_INCLUDES.has(path.basename(i)))
	};
}

function samples(dir: string): string[] {
	return (
		readdirSync(path.join(P4C, dir))
			.filter((f) => f.endsWith('.p4'))
			.sort()
			.map((f) => path.join(P4C, dir, f))
			// A few samples link into backend folders the sparse checkout leaves out.
			.filter((f) => existsSync(f))
	);
}

/** The programs p4c accepts, analysed one at a time so only one is in memory. */
function* validSamples(): Generator<Sample> {
	for (const file of samples('p4_16_samples')) {
		yield analyse(file);
	}
}

function run(): KnownFailures {
	const parseFailures: string[] = [];
	const resolveFailures: string[] = [];
	let parsed = 0;
	let resolved = 0;
	for (const { name, analysis, onlyResolvable } of validSamples()) {
		parsed++;
		if (analysis.parseErrors.length > 0) {
			parseFailures.push(name);
		}
		const mustResolve = onlyResolvable && !/-bmv2-error|_error/.test(name);
		if (!mustResolve) {
			continue;
		}
		resolved++;
		if (errorsOf(analysis).length > 0) {
			resolveFailures.push(name);
		}
	}
	const errorSamples = samples('p4_16_errors');
	const rejectFailures = errorSamples
		.filter((file) => errorsOf(analyse(file).analysis).length === 0)
		.map((file) => path.basename(file));
	return {
		parse: { total: parsed, failures: parseFailures },
		resolve: { total: resolved, failures: resolveFailures },
		reject: { total: errorSamples.length, failures: rejectFailures }
	};
}

function print(results: KnownFailures): void {
	for (const tier of TIERS) {
		const { total, failures } = results[tier];
		const passed = total - failures.length;
		console.log(`${tier}: ${passed}/${total} (${Math.round((100 * passed) / total)}%)`);
	}
}

function compare(results: KnownFailures): void {
	if (process.argv.includes('--update')) {
		writeFileSync(KNOWN, JSON.stringify(results, null, '\t') + '\n');
		console.log(`Wrote ${KNOWN}.`);
		return;
	}
	const known: KnownFailures = JSON.parse(readFileSync(KNOWN, 'utf8'));
	let newFailures = 0;
	for (const tier of TIERS) {
		const failing = new Set(results[tier].failures);
		const allowed = new Set(known[tier].failures);
		const fresh = [...failing].filter((name) => !allowed.has(name));
		const fixed = [...allowed].filter((name) => !failing.has(name));
		for (const name of fresh) {
			console.log(`NEW ${tier} failure: ${name}`);
		}
		if (fixed.length > 0) {
			console.log(`${fixed.length} ${tier} sample(s) now pass; shrink the list with --update.`);
		}
		newFailures += fresh.length;
	}
	process.exit(newFailures > 0 ? 1 : 0);
}

/** The 25 most common error messages across the samples, then where `--explain <text>` first appears in each. */
function explain(want: string | undefined): void {
	const counts = new Map<string, number>();
	const firstMatches: string[] = [];
	for (const { name, analysis, onlyResolvable } of validSamples()) {
		const messages =
			analysis.parseErrors.length > 0
				? analysis.parseErrors.map((e) => `PARSE ${e.message}`)
				: onlyResolvable
					? errorsOf(analysis)
					: [];
		for (const m of new Set(messages.map((x) => x.replace(/`[^`]*`/g, '`_`')))) {
			counts.set(m, (counts.get(m) ?? 0) + 1);
		}
		const match = want
			? analysis.problems.find(
					(d) => d.severity === 'error' && d.code !== 'preprocessor' && d.message.includes(want)
				)
			: undefined;
		if (match) {
			const line = (analysis.map.toLocation(match.span)?.range.start.line ?? 0) + 1;
			const context = analysis.unit.text.slice(match.span.start - 30, match.span.end + 20).replace(/\n/g, '⏎');
			firstMatches.push(`${name}:${line}: ${match.message} | ${context}`);
		}
	}
	for (const [m, n] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
		console.log(n, m);
	}
	firstMatches.forEach((m) => console.log(m));
}

if (process.argv.includes('--explain')) {
	explain(process.argv[process.argv.indexOf('--explain') + 1]);
} else {
	const results = run();
	print(results);
	compare(results);
}
