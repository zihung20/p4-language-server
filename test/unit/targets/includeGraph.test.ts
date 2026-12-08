import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FileStore } from '../../../server/src/files/index.js';
import { IncludeGraph } from '../../../server/src/targets/includeGraph.js';
import { fixtureUri } from '../../helpers/session.js';

// Files that exist only as editor text, so a test can create and delete them.
const MAIN = fixtureUri('include-created', 'main.p4');
const LATER = fixtureUri('include-created', 'later.p4');

interface GraphFixture {
	readonly store: FileStore;
	readonly graph: IncludeGraph;
}

function graphWithMain(laterExists: boolean): GraphFixture {
	const store = new FileStore({ libraryPaths: [] });
	store.setOverlay(MAIN, '#include "later.p4"\n');
	if (laterExists) {
		store.setOverlay(LATER, '');
	}
	const graph = new IncludeGraph(store);
	graph.update(MAIN);
	return { store, graph };
}

describe('include graph', () => {
	it('links an include to a file created after the includer was scanned', () => {
		const { store, graph } = graphWithMain(false);
		store.setOverlay(LATER, 'const bit<8> X = 1;\n');
		assert.equal(graph.update(LATER), true);
		assert.deepEqual(graph.roots(), [MAIN]);
		assert.ok(graph.reach(MAIN).has(LATER));
	});

	it('unlinks an include whose file is deleted', () => {
		const { store, graph } = graphWithMain(true);
		graph.update(LATER);
		assert.equal(graph.includesOf(MAIN)[0]?.uri, LATER);
		store.setOverlay(LATER, undefined);
		graph.update(LATER);
		assert.equal(graph.includesOf(MAIN)[0]?.uri, undefined);
	});
});
