import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { computeFlattenedUnit, computeSymbolAtCursor } from '../../../server/src/features/inspect.js';
import { cursorAt, exampleSessionFor, exampleUri } from '../../helpers/session.js';

const BASIC = exampleUri('basic', 'basic.p4');
const label = (uri: string): string => path.basename(uri);

describe('inspect', () => {
	it('heads each file of the flattened unit with its name and first unit line', () => {
		const session = exampleSessionFor('basic');
		const flattened = computeFlattenedUnit(session.analysisFor(BASIC), label);
		assert.match(flattened, /^\/\/ ===== basic\.p4 \(unit line 1\)/m);
	});

	it('names the symbol at the cursor and where it is declared', () => {
		const session = exampleSessionFor('basic');
		const at = cursorAt(session, BASIC, 'hdr.ipv4.ttl = ', 'hdr.ipv4.'.length);
		const described = computeSymbolAtCursor(session.allUnits(at.analysis), at, label);
		assert.match(described, /ttl/);
		assert.match(described, /basic\.p4:43/);
	});
});
