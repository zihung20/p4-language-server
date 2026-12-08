import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globSync } from 'tinyglobby';
import { defineLoader } from 'vitepress';

// Tables the docs show, read from the code at build time so they cannot drift.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');

export interface Row {
	readonly [column: string]: string;
}

export interface SourceData {
	readonly settings: Row[];
	readonly commands: Row[];
	readonly rules: Row[];
	readonly codes: Row[];
	readonly bench: Bench;
}

export interface Bench {
	readonly environment: Row;
	readonly budgetMs: number;
	readonly workloads: Row[];
	/** One row per measured step, a column per workload (in ms), plus each stage's share of a keystroke. */
	readonly rows: Row[];
}

interface BenchResults {
	readonly environment: Row;
	readonly budgetMs: number;
	readonly workloads: { name: string; description: string; rows: { group: string; step: string; ms: number }[] }[];
}

declare const data: SourceData;
export { data };

interface ConfigProperty {
	readonly default?: unknown;
	readonly description?: string;
	readonly markdownDescription?: string;
}

interface Manifest {
	readonly contributes: {
		readonly configuration: { readonly properties: Record<string, ConfigProperty> };
		readonly commands: readonly { readonly command: string; readonly title: string; readonly category?: string }[];
	};
}

function settings(manifest: Manifest): Row[] {
	return Object.entries(manifest.contributes.configuration.properties).map(([name, property]) => ({
		name,
		default: JSON.stringify(property.default),
		description: property.markdownDescription ?? property.description ?? ''
	}));
}

function commands(manifest: Manifest): Row[] {
	return manifest.contributes.commands.map((c) => ({ title: `${c.category ?? 'P4'}: ${c.title}`, command: c.command }));
}

/** Each built-in rule's fields, and which pack lists it in `rules/index.ts`. */
function rules(): Row[] {
	const index = read('server/src/rules/index.ts');
	const owner = (name: string): string => {
		if (new RegExp(`CORE_RULES[^=]*= \\[[^\\]]*\\b${name}\\b`).test(index)) {
			return 'every pack';
		}
		return new RegExp(`(\\w+): \\[[^\\]]*\\b${name}\\b`).exec(index)?.[1] ?? 'unlisted';
	};
	return globSync('server/src/rules/builtin/*.ts', { cwd: ROOT }).map((file) => {
		const text = read(file);
		const field = (key: string): string => new RegExp(`${key}: '([^']*)'`).exec(text)?.[1] ?? '';
		const name = /export const (\w+)/.exec(text)?.[1] ?? '';
		return {
			id: field('id'),
			severity: field('defaultSeverity'),
			pack: owner(name),
			params: /params: (\{[^}]*\})/.exec(text)?.[1] ?? '',
			description: field('description'),
			file: file.replace('server/src/', '')
		};
	});
}

const CODE =
	/code: '([a-z]+(?:-[a-z]+)*)'|\b(?:report|unresolved)\((?:[^;]|;(?!\s*\n))*?'([a-z]+(?:-[a-z]+)+)'(?:,\s*'(error|warning|info)')?,?\s*\)/gs;

/** Every diagnostic code the server itself reports, with where and how severe. */
function codes(): Row[] {
	return globSync('server/src/{analysis,parser,preproc,unit}/**/*.ts', { cwd: ROOT })
		.flatMap((file) => {
			const text = read(file);
			return [...text.matchAll(CODE)].map((match) => {
				const before = text.slice(Math.max(0, match.index - 400), match.index);
				const nearby = [...before.matchAll(/severity: '(\w+)'/g)].at(-1)?.[1];
				const severity = match[2] ? (match[3] ?? 'error') : (nearby ?? 'varies');
				const line = text.slice(0, match.index).split('\n').length;
				return { code: match[1] ?? match[2] ?? '', severity, where: `${file.replace('server/src/', '')}:${line}` };
			});
		})
		.sort((a, b) => a.where.localeCompare(b.where, 'en', { numeric: true }));
}

/** `test/bench/results.json`, written by `npm run bench`, pivoted for the docs. */
function bench(): Bench {
	const results = JSON.parse(read('test/bench/results.json')) as BenchResults;
	const largest = results.workloads.at(-1);
	const keystroke = largest?.rows.find((r) => r.group === 'edit')?.ms ?? 0;
	const rows = (results.workloads[0]?.rows ?? []).map(({ group, step }) => {
		const columns = Object.fromEntries(results.workloads.map((w) => [w.name, (w.rows.find((r) => r.step === step)?.ms ?? 0).toFixed(2)]));
		const ms = largest?.rows.find((r) => r.step === step)?.ms ?? 0;
		const share = group === 'stage' && keystroke > 0 ? `${Math.round((100 * ms) / keystroke)}%` : '';
		return { group, step, ...columns, share };
	});
	const workloads = results.workloads.map(({ name, description }) => ({ name, description }));
	return { environment: results.environment, budgetMs: results.budgetMs, workloads, rows };
}

export default defineLoader({
	watch: ['../../../package.json', '../../../server/src/**/*.ts', '../../../test/bench/results.json'],
	load(): SourceData {
		const manifest = JSON.parse(read('package.json')) as Manifest;
		return { settings: settings(manifest), commands: commands(manifest), rules: rules(), codes: codes(), bench: bench() };
	}
});
