import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Analyzer } from '../../../server/src/analysis/analyzer.js';
import { FileStore } from '../../../server/src/files/index.js';
import { BUNDLED, V1MODEL } from '../../helpers/packs.js';
import { analyzeText } from '../../helpers/analyze.js';
import { diagnosticsOf, messageOf } from '../../helpers/diagnostics.js';
import { CURSOR, labels, diagnosticCodes } from '../../helpers/featureFixture.js';

describe('example1.p4 (the file F5 opens)', () => {
	const source = readFileSync('test/fixtures/example/example1.p4', 'utf8');

	it('analyzes with no errors', () => {
		const includes = new FileStore({ userPaths: [], bundledPath: BUNDLED });
		const analyzer = new Analyzer(includes);
		const uri = pathToFileURL(path.resolve('test/fixtures/example/example1.p4')).toString();
		const analysis = analyzeText(analyzer, uri, source, V1MODEL);

		const errors = diagnosticsOf(analysis).filter((d) => d.severity === 1);

		assert.deepEqual(
			errors.map((d) => messageOf(d)),
			[]
		);
	});

	it('offers its own states when completing a transition', () => {
		const marked = source.replace('transition parse_ethernet;', `transition ${CURSOR}`);
		const offered = labels(marked);
		for (const state of ['parse_ethernet', 'parse_ipv4', 'parse_mytunnel', 'accept', 'reject']) {
			assert.ok(offered.includes(state), `expected ${state}; got ${offered.join(', ')}`);
		}
	});

	it('reports parse_mytunnel as unreachable once its select arm is removed', () => {
		const broken = source.replace('TYPE_MYTUNNEL: parse_mytunnel;', '');
		assert.ok(diagnosticCodes(broken).includes('unreachable-state'));
	});

	it('reports myTunnel as stripped once its emit is removed', () => {
		const broken = source.replace('packet.emit(hdr.myTunnel);', '');
		assert.ok(diagnosticCodes(broken).includes('header-not-emitted'));
	});
});
