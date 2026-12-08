import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globSync } from 'tinyglobby';
import { defineLoader } from 'vitepress';
import {
	BUILTIN_PACK_RULES,
	CORE_RULES,
	type Rule
} from '../../../server/src/frontend/semantics/checks/rules/index.ts';

// Tables the docs show, read from the code at build time so they cannot drift.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');

export interface Row {
	readonly [column: string]: string;
}

export interface SourceData {
	readonly settings: Row[];
	readonly projectKeys: Row[];
	readonly packs: Row[];
	readonly commands: Row[];
	readonly rules: Row[];
	readonly codes: Row[];
}

declare const data: SourceData;
export { data };

interface ConfigProperty {
	readonly default?: unknown;
	readonly description?: string;
	readonly markdownDescription?: string;
	readonly properties?: Record<string, ConfigProperty>;
	readonly additionalProperties?: ConfigProperty | boolean;
}

interface Command {
	readonly command: string;
	readonly title: string;
	readonly category?: string;
}

interface Contributions {
	readonly configuration: { readonly properties: Record<string, ConfigProperty> };
	readonly commands: readonly Command[];
}

interface Manifest {
	readonly contributes: Contributions;
}

function row(name: string, property: ConfigProperty): Row {
	return {
		name,
		default: property.default === undefined ? '' : JSON.stringify(property.default).replace(/,/g, ', '),
		description: property.markdownDescription ?? property.description ?? ''
	};
}

function settings(manifest: Manifest): Row[] {
	return Object.entries(manifest.contributes.configuration.properties).map(([name, property]) => row(name, property));
}

/** Every key of `p4project.json`, from its schema; an object's keys are listed as `parent.key`. */
function projectKeys(): Row[] {
	const schema: ConfigProperty = JSON.parse(read('schemas/p4project.schema.json'));
	const walk = (prefix: string, properties: Record<string, ConfigProperty>): Row[] =>
		Object.entries(properties).flatMap(([key, property]) => {
			const name = `${prefix}${key}`;
			const each =
				typeof property.additionalProperties === 'object'
					? property.additionalProperties.properties
					: undefined;
			if (property.properties) {
				return walk(`${name}.`, property.properties);
			}
			return [row(name, property), ...(each ? walk(`${name}.<name>.`, each) : [])];
		});
	return walk('', schema.properties ?? {});
}

interface PackCompiler {
	readonly command: readonly string[];
	readonly enabledByDefault?: boolean;
}

interface PackManifest {
	readonly id: string;
	readonly alwaysOn?: boolean;
	readonly detect?: { readonly includes?: readonly string[] };
	readonly compiler?: PackCompiler;
}

interface PackFolder {
	readonly pack: PackManifest;
	readonly folder: string;
}

/** The packs in `packs/`, which ship with the extension, and what each adds beyond its headers. */
function packs(ruleRows: Row[]): Row[] {
	return globSync('packs/*/pack.json', { cwd: ROOT })
		.map((file): PackFolder => ({ pack: JSON.parse(read(file)), folder: path.dirname(file) }))
		.sort(
			(a, b) =>
				Number(b.pack.alwaysOn ?? false) - Number(a.pack.alwaysOn ?? false) ||
				a.pack.id.localeCompare(b.pack.id)
		)
		.map(({ pack, folder }) => {
			const compiler = pack.compiler;
			return {
				pack: pack.id,
				'selected by': pack.alwaysOn
					? 'every program'
					: (pack.detect?.includes ?? []).map((name) => `\`<${name}>\``).join(', '),
				'hover docs': existsSync(path.join(ROOT, folder, 'docs.json')) ? 'yes' : '',
				rules: ruleRows
					.filter((rule) => rule.pack === pack.id)
					.map((rule) => `\`${rule.id}\``)
					.join(', '),
				compiler: compiler
					? `\`${compiler.command[0]}\`${compiler.enabledByDefault === false ? ', once a target sets `compiler`' : ''}`
					: ''
			};
		});
}

function commands(manifest: Manifest): Row[] {
	return manifest.contributes.commands.map((c) => ({
		title: `${c.category ?? 'P4'}: ${c.title}`,
		command: c.command
	}));
}

/** Each built-in rule and which pack it comes with. */
function rules(): Row[] {
	const toRow = (rule: Rule, pack: string): Row => ({
		id: rule.id,
		severity: rule.defaultSeverity,
		pack,
		params: Object.entries(rule.params ?? {})
			.map(([key, value]) => `${key}: ${String(value)}`)
			.join(', '),
		description: rule.description
	});
	return [
		...CORE_RULES.map((rule) => toRow(rule, 'every pack')),
		...Object.entries(BUILTIN_PACK_RULES).flatMap(([pack, list]) => list.map((rule) => toRow(rule, pack)))
	];
}

/** Every code the server reports, from `frontend/semantics/problems/codes.ts`, with its severity and meaning. */
function codes(CODES: Codes): Row[] {
	return Object.entries(CODES).map(([code, entry]) => ({ code, ...entry }));
}

type Codes = typeof import('../../../server/src/frontend/semantics/problems/codes.ts').CODES;

interface CodesModule {
	readonly CODES: Codes;
}

/**
 * Imported when the loader runs, so VitePress's esbuild never bundles server code: that
 * esbuild is older than ours and warns on the server's ES2024 target.
 */
async function loadCodes(): Promise<Codes> {
	const url = new URL('../../../server/src/frontend/semantics/problems/codes.ts', import.meta.url).href;
	const module: CodesModule = await import(url);
	return module.CODES;
}

export default defineLoader({
	watch: [
		'../../../package.json',
		'../../../schemas/*.json',
		'../../../packs/*/pack.json',
		'../../../server/src/**/*.ts'
	],
	async load(): Promise<SourceData> {
		const manifest: Manifest = JSON.parse(read('package.json'));
		const ruleRows = rules();
		return {
			settings: settings(manifest),
			projectKeys: projectKeys(),
			packs: packs(ruleRows),
			commands: commands(manifest),
			rules: ruleRows,
			codes: codes(await loadCodes())
		};
	}
});
