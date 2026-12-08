import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MarkupContent } from 'vscode-languageserver';
import { computeHover } from '../../../server/src/features/hover.js';
import { fixtureUri, positionOf, sessionFor } from '../../helpers/session.js';

// pipeline.p4 is included by the entry main.p4, so the hover's unit is main.p4's.
const PIPELINE = fixtureUri('two-targets/targets/bmv2/pipeline.p4');

function hoverAt(needle: string, into: number): string {
	const session = sessionFor('two-targets');
	const at = session.locate(PIPELINE, positionOf(session, PIPELINE, needle, into))!;
	return (computeHover(at)?.contents as MarkupContent | undefined)?.value ?? '';
}

describe('hover "Declared in" line', () => {
	it('is left out for a symbol declared in the hovered file, even when that is not the entry', () => {
		assert.doesNotMatch(hoverAt('inout metadata meta', 7), /Declared in/);
	});

	it('names the file for a symbol declared in another file', () => {
		assert.match(hoverAt('verdicts_t verdicts', 1), /Declared in `top\.p4`/);
	});
});
