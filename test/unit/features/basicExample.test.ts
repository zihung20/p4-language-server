import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { V1MODEL } from '../../helpers/packs.js';
import { analyzeSource } from '../../helpers/analyze.js';
import { diagnosticsOf, errorMessages } from '../../helpers/diagnostics.js';
import { CURSOR, labels, diagnosticCodes } from '../../helpers/featureFixture.js';

describe('examples/basic/basic.p4 (the file F5 opens)', () => {
	const source = readFileSync('examples/basic/basic.p4', 'utf8');

	it('analyzes with no errors', () => {
		const uri = pathToFileURL(path.resolve('examples/basic/basic.p4')).toString();
		const analysis = analyzeSource(source, { uri, pack: V1MODEL });
		assert.deepEqual(errorMessages(diagnosticsOf(analysis)), []);
	});

	it('offers its own states when completing a transition', () => {
		const marked = source.replace('transition parse_ethernet;', `transition ${CURSOR}`);
		const offered = labels(marked);
		for (const state of ['parse_ethernet', 'parse_ipv4', 'parse_mytunnel', 'accept', 'reject']) {
			assert.ok(offered.includes(state), `expected ${state}; got ${offered.join(', ')}`);
		}
	});

	it('reports a misspelt parser state, as Get started shows', () => {
		const broken = source.replace('transition parse_ethernet;', 'transition parse_ether;');
		assert.ok(diagnosticCodes(broken).includes('unknown-state'));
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
