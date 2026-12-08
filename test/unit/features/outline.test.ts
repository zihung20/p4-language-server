import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DocumentSymbol } from 'vscode-languageserver';
import { computeDocumentSymbols } from '../../../server/src/features/outline.js';
import { VIRTUAL } from '../../helpers/analyze.js';
import { fixture, program } from '../../helpers/featureFixture.js';

describe('outline', () => {
	it('builds a hierarchical outline', () => {
		const source = program(`
parser MyParser(packet_in packet, out headers hdr) {
    state start { transition accept; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}
control MyIngress(inout headers hdr) {
    action drop() { }
    table t { actions = { drop; } }
    apply { t.apply(); }
}`);
		const f = fixture(source);
		const outline = computeDocumentSymbols(f.analysis, VIRTUAL);
		const names = outline.map((s) => s.name);
		assert.ok(names.includes('ethernet_t'));
		assert.ok(names.includes('MyParser'));
		assert.ok(names.includes('MyIngress'));

		const parser = outline.find((s) => s.name === 'MyParser')!;
		assert.deepEqual(
			parser.children?.map((c) => c.name),
			['start', 'parse_ethernet']
		);
		assert.match(parser.children![1]!.detail ?? '', /→ accept/);

		const ingress = outline.find((s) => s.name === 'MyIngress')!;
		assert.deepEqual(
			ingress.children?.map((c) => c.name),
			['drop', 't']
		);
	});

	it('leaves half-typed names out of the outline', () => {
		// Every name here is missing, which is what the outline sees between
		// keystrokes. An empty name would make VS Code reject the whole
		// response, so these entries are dropped instead.
		const f = fixture(`
header h_t {
    bit<8>
}
enum e_t { }
extern X { void }
parser P() {
    state { transition accept; }
}`);
		const outline = computeDocumentSymbols(f.analysis, VIRTUAL);
		const names: string[] = [];
		const walk = (symbols: readonly DocumentSymbol[]): void => {
			for (const symbol of symbols) {
				names.push(symbol.name);
				walk(symbol.children ?? []);
			}
		};
		walk(outline);

		assert.ok(names.length > 0);
		assert.ok(
			names.every((name) => name !== ''),
			`empty name in ${JSON.stringify(names)}`
		);
		assert.ok(names.includes('h_t'));
	});
});
