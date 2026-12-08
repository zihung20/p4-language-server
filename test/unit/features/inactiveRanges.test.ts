import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Range } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { computeInactiveRanges } from '../../../server/src/features/inactiveRanges.js';
import { fixture } from '../../helpers/featureFixture.js';
import { exampleSessionFor, exampleUri } from '../../helpers/session.js';

/** The text a range covers, trimmed, so the test reads as what the user sees dimmed. */
function dimmed(source: string, range: Range): string {
	return TextDocument.create('', 'p4', 0, source).getText(range).trim();
}

describe('inactive ranges', () => {
	it('dims the code an #if switches off, and not the directives', () => {
		const source = '#ifdef LARGE\nconst bit<32> SIZE = 65536;\n#else\nconst bit<32> SIZE = 1024;\n#endif\n';
		const f = fixture(source);
		assert.deepEqual(
			computeInactiveRanges(f.analysis, f.uri).map((r) => dimmed(source, r)),
			['const bit<32> SIZE = 65536;']
		);
	});

	it('dims nothing when every line is active', () => {
		const f = fixture('header live_t { }');
		assert.deepEqual(computeInactiveRanges(f.analysis, f.uri), []);
	});

	it('dims the large table size in examples/basic, whose p4project.json leaves LARGE_TABLES off', () => {
		const uri = exampleUri('basic', 'basic.p4');
		const source = readFileSync('examples/basic/basic.p4', 'utf8');
		const ranges = computeInactiveRanges(exampleSessionFor('basic').analysisFor(uri), uri);
		assert.deepEqual(
			ranges.map((r) => dimmed(source, r)),
			['const bit<32> TABLE_SIZE = 65536;']
		);
	});

	it("follows a target's own defines from p4project.json in examples/two-targets", () => {
		const uri = exampleUri('two-targets', 'shared', 'check.p4');
		const source = readFileSync('examples/two-targets/shared/check.p4', 'utf8');
		const dimmedUnder = (target: string): string[] => {
			const session = exampleSessionFor('two-targets');
			session.projects.selectTarget(target);
			return computeInactiveRanges(session.analysisFor(uri), uri).map((r) => dimmed(source, r));
		};

		assert.deepEqual(dimmedUnder('bmv2'), ['hdr.arp.hwType: exact;']);
		assert.deepEqual(dimmedUnder('tofino'), []);
	});
});
