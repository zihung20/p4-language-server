import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureUri, sessionFor } from '../../helpers/session.js';

describe('project model', () => {
	it('finds the pack through the entry include chain, not only its own lines', () => {
		const session = sessionFor('two-targets');
		const targets = session.projects.targets.map((t) => [t.name, t.pack?.id]);
		assert.deepEqual(targets.sort(), [
			['bmv2', 'v1model'],
			['tofino', 'tna']
		]);
	});

	it('takes entries to be the files no other file includes', () => {
		const session = sessionFor('two-targets');
		assert.deepEqual(session.projects.targets.find((t) => t.name === 'bmv2')?.entries, [fixtureUri('two-targets/targets/bmv2/main.p4')]);
	});

	it('scans an include cycle without hanging and finds no entry in it', () => {
		const session = sessionFor('cycle');
		assert.deepEqual(session.projects.of(fixtureUri('cycle', 'a.p4'))?.graph.roots(), []);
	});

	it('gives one entry with two define sets two targets', () => {
		const session = sessionFor('profiles');
		assert.deepEqual(
			session.projects.targets.map((t) => t.name),
			['small', 'large']
		);
		assert.equal(session.activeTarget, 'large');
	});

	it('stops auto-detect at the entry cap', () => {
		const log: string[] = [];
		const session = sessionFor('two-targets', { maxAutoEntries: 1 }, log);
		assert.equal(session.projects.targets.length, 0);
		assert.match(log.join('\n'), /p4project\.json/);
	});

	it('prints the include chain from the entry down to a file', () => {
		const session = sessionFor('two-targets');
		const chain = session.projects
			.of(fixtureUri('two-targets'))!
			.graph.chain(fixtureUri('two-targets/targets/bmv2/main.p4'), fixtureUri('two-targets/shared/check.p4'));
		assert.deepEqual(
			chain?.map((u) => u.split('/two-targets/')[1]),
			['targets/bmv2/main.p4', 'targets/bmv2/pipeline.p4', 'shared/top.p4', 'shared/check.p4']
		);
	});

	it('keeps a folder with its own p4project.json out of the parent project', () => {
		const session = sessionFor('nested');
		const outer = session.projects.of(fixtureUri('nested', 'outer.p4'))!;
		const inner = session.projects.of(fixtureUri('nested', 'repo', 'main.p4'))!;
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
		assert.equal(session.activeTargetFor(fixtureUri('nested', 'outer.p4')), 'bmv2');
		assert.equal(session.activeTargetFor(fixtureUri('nested', 'repo', 'main.p4')), 'repo');
	});

	it('compiles nothing in an untrusted workspace', () => {
		const main = fixtureUri('two-targets', 'targets', 'bmv2', 'main.p4');
		assert.deepEqual(sessionFor('two-targets').unitsToCompile(main), []);
		assert.equal(sessionFor('two-targets', {}, [], true).unitsToCompile(main).length, 1);
	});
});
