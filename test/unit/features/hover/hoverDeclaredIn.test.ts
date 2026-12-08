import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeHover } from '../../../../server/src/features/hover/index.js';
import { cursorAt, exampleUri, exampleSessionFor } from '../../../helpers/session.js';
import { markdownOf } from '../../../helpers/featureFixture.js';

// pipeline.p4 is included by the entry main.p4, so the hover's unit is main.p4's.
const PIPELINE = exampleUri('two-targets/targets/bmv2/pipeline.p4');
// check.p4 is shared: bmv2 and tofino each include it, with their own SIZE.
const CHECK = exampleUri('two-targets/shared/check.p4');

function hoverAt(needle: string, into: number, uri = PIPELINE, target?: string): string {
	const session = exampleSessionFor('two-targets');
	if (target) {
		assert.ok(session.projects.selectTarget(target));
	}
	return markdownOf(computeHover(cursorAt(session, uri, needle, into)));
}

describe('hover "Declared in" line', () => {
	it('is left out for a symbol declared in the hovered file, even when that is not the entry', () => {
		assert.doesNotMatch(hoverAt('inout metadata meta', 7), /Declared in/);
	});

	it('names the file for a symbol declared in another file, as a path from the hovered file', () => {
		assert.match(hoverAt('verdicts_t verdicts', 1), /Declared in `\.\.\/\.\.\/shared\/top\.p4`/);
	});

	it('tells same-named files apart, and follows the selected target', () => {
		const tofino = hoverAt('SIZE;', 1, CHECK, 'tofino');
		assert.match(tofino, /Declared in `\.\.\/targets\/tofino\/resources\.p4`/);
		const bmv2 = hoverAt('SIZE;', 1, CHECK, 'bmv2');
		assert.match(bmv2, /Declared in `\.\.\/targets\/bmv2\/resources\.p4`/);
	});
});

describe('hover on a constant', () => {
	it('shows its value as the selected target sees it', () => {
		assert.match(hoverAt('SIZE;', 1, CHECK, 'tofino'), /const int SIZE = 64/);
		assert.match(hoverAt('SIZE;', 1, CHECK, 'bmv2'), /const int SIZE = 128/);
	});
});
