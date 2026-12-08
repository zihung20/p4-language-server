import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeDefinition } from '../../../server/src/features/definition.js';
import { computeHover } from '../../../server/src/features/hover/index.js';
import { fixture, program } from '../../helpers/featureFixture.js';

// Text in a comment or a string is not code: no hover and no Cmd+hover definition preview.
const control = (body: string) => program(`control MyIngress(inout headers hdr) { ${body} apply {} }`);

describe('hover and definition inside comments and strings', () => {
	for (const [where, source] of [
		['a block comment', control('/* One group p▸er LAG */ action a() {}')],
		['a line comment that names a declaration', control('// see My▸Ingress\n action a() {}')],
		['an @name string that names a declaration', control('@name(".My▸Ingress.x") action a() {}')]
	] as const) {
		it(`offers nothing in ${where}`, () => {
			const f = fixture(source);
			assert.equal(computeHover(f), undefined);
			assert.deepEqual(computeDefinition(f), []);
		});
	}
});
