import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureUri, sessionFor, exampleUri, exampleSessionFor } from '../../helpers/session.js';

describe('project model', () => {
	it('finds the pack through the entry include chain, not only its own lines', () => {
		const session = sessionFor('auto-detect');
		const targets = session.projects.targets.map((t) => [t.name, t.pack?.id]);
		assert.deepEqual(targets.sort(), [
			['bmv2', 'v1model-bmv2'],
			['tofino', 'tna-tofino']
		]);
	});

	it('takes entries to be the files no other file includes', () => {
		const session = sessionFor('auto-detect');
		assert.deepEqual(session.projects.targets.find((t) => t.name === 'bmv2')?.entries, [
			fixtureUri('auto-detect/bmv2/main.p4')
		]);
	});

	it('scans an include cycle without hanging and finds no entry in it', () => {
		const session = sessionFor('cycle');
		assert.deepEqual(session.projects.projectOf(fixtureUri('cycle', 'a.p4'))?.graph.roots(), []);
	});

	it('gives one entry with two define sets two targets', () => {
		const session = sessionFor('profiles');
		assert.deepEqual(
			session.projects.targets.map((t) => t.name),
			['small', 'large']
		);
		assert.equal(session.projects.activeTarget, 'large');
	});

	it('prints the include chain from the entry down to a file', () => {
		const session = exampleSessionFor('two-targets');
		const chain = session.projects.includeChain(exampleUri('two-targets/shared/check.p4'));
		assert.deepEqual(
			chain.map((u) => u.split('/two-targets/')[1]),
			['targets/bmv2/main.p4', 'targets/bmv2/pipeline.p4', 'shared/top.p4', 'shared/check.p4']
		);
	});

	it('keeps a folder with its own p4project.json out of the parent project', () => {
		const session = sessionFor('nested');
		const outer = session.projects.projectOf(fixtureUri('nested', 'outer.p4'));
		const inner = session.projects.projectOf(fixtureUri('nested', 'repo', 'main.p4'));
		assert.ok(outer && inner);
		assert.notEqual(outer, inner);
		assert.deepEqual(
			outer.targets.flatMap((t) => t.entries),
			[fixtureUri('nested', 'outer.p4')]
		);
		assert.deepEqual(
			inner.targets.map((t) => [t.name, t.entries]),
			[['repo', [fixtureUri('nested', 'repo', 'main.p4')]]]
		);
		// One active target name; a project without it uses its own default.
		assert.equal(session.projects.activeTargetFor(fixtureUri('nested', 'outer.p4')), 'bmv2');
		assert.equal(session.projects.activeTargetFor(fixtureUri('nested', 'repo', 'main.p4')), 'repo');
	});
});
