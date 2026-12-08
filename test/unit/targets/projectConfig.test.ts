import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { DiagnosticSeverity } from 'vscode-languageserver';
import { DEFAULT_CONFIG, readProjectConfig } from '../../../server/src/targets/projectConfig.js';
import { computeInactiveRanges } from '../../../server/src/features/inactiveRanges.js';
import { FIXTURES, fixtureUri, sessionFor } from '../../helpers/session.js';
import { declaredDefaults } from '../../helpers/manifest.js';

const MAIN = fixtureUri('project-settings', 'main.p4');

const TEMPLATE = path.resolve('schemas/template');

interface SchemaNode {
	readonly properties?: Record<string, SchemaNode>;
	readonly additionalProperties?: SchemaNode | boolean;
}

function schemaKeys(node: SchemaNode): string[] {
	const each = typeof node.additionalProperties === 'object' ? node.additionalProperties : undefined;
	return [
		...Object.entries(node.properties ?? {}).flatMap(([key, child]) => [key, ...schemaKeys(child)]),
		...(each ? schemaKeys(each) : [])
	];
}

describe('templates', () => {
	it('p4project.json changes nothing when copied as it is', () => {
		assert.deepEqual(readProjectConfig(TEMPLATE), DEFAULT_CONFIG);
	});

	it('settings.json holds every VS Code setting at its default', () => {
		assert.deepEqual(parseJsonc(readFileSync(path.join(TEMPLATE, 'settings.json'), 'utf8')), declaredDefaults());
	});

	it('p4project.json shows every key of the schema', () => {
		const schema: SchemaNode = JSON.parse(readFileSync('schemas/p4project.schema.json', 'utf8'));
		const text = readFileSync(path.join(TEMPLATE, 'p4project.json'), 'utf8');
		const missing = schemaKeys(schema).filter((key) => !text.includes(`"${key}"`));
		assert.deepEqual(missing, []);
	});
});

describe('p4project.json settings', () => {
	it('fills every key left out with its default, and adds exclude to the default globs', () => {
		const config = readProjectConfig(path.join(FIXTURES, 'too-many-entries'));
		assert.equal(config.maxAutoEntries, 1);
		assert.deepEqual(config.exclude, DEFAULT_CONFIG.exclude);
		assert.deepEqual(config.compiler, DEFAULT_CONFIG.compiler);
		assert.equal(config.targets, undefined);
	});

	it('resolves includePaths from the project folder', () => {
		const config = readProjectConfig(path.join(FIXTURES, 'project-settings'));
		assert.deepEqual(config.includePaths, [path.join(FIXTURES, 'project-settings', 'include')]);
	});

	it('applies defines and includePaths to an auto-detected target', () => {
		const session = sessionFor('project-settings');
		assert.deepEqual(
			session.projects.targets.map((t) => t.name),
			['tofino']
		);
		assert.deepEqual(computeInactiveRanges(session.analysisFor(MAIN), MAIN), [], 'WIDE is defined');
		assert.deepEqual(
			session.diagnosticsFor(MAIN).map((d) => d.code),
			['select-no-default'],
			'pair.p4 is found, limitBits 48 lets the 48-bit if pass, and unreachable-state is off'
		);
	});

	it("sets the severity of one of the server's own codes from rules", () => {
		const session = sessionFor('project-settings');
		const [problem] = session.diagnosticsFor(MAIN);
		assert.equal(problem?.code, 'select-no-default');
		assert.equal(problem?.severity, DiagnosticSeverity.Error);
	});

	it('stops auto-detect at maxAutoEntries', () => {
		const log: string[] = [];
		const session = sessionFor('too-many-entries', {}, log);
		assert.equal(session.projects.targets.length, 0);
		assert.match(log.join('\n'), /More than 1 entries.*p4project\.json/);
	});

	it('reads the projects again when a p4project.json changes on disk', () => {
		const session = sessionFor('project-settings');
		const main = fixtureUri('project-settings', 'main.p4');
		const configBefore = session.projects.configFor(main);
		const analysisBefore = session.analysisFor(main);
		session.fileChangedOnDisk(fixtureUri('project-settings', 'p4project.json'));
		assert.notEqual(session.projects.configFor(main), configBefore, 'p4project.json read again');
		assert.notEqual(session.analysisFor(main), analysisBefore, 'analyses made under the old settings dropped');
		assert.equal(session.projects.activeTarget, 'tofino');
	});
});
