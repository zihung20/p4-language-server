import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeSemanticTokens, SEMANTIC_TOKENS_LEGEND } from '../../../server/src/features/semanticTokens.js';
import { fixture, program } from '../../helpers/featureFixture.js';

/** One semantic token, decoded back to its text, type and modifiers. */
interface DecodedToken {
	readonly text: string;
	readonly type: string;
	readonly modifiers: string[];
}

describe('semantic tokens', () => {
	/** Decodes the flat token array into `{ text, type, modifiers }` records. */
	function decode(source: string): DecodedToken[] {
		const f = fixture(source);
		const { data } = computeSemanticTokens(f.analysis, f.uri);
		const lines = f.analysis.unit.text.split('\n');
		const result: DecodedToken[] = [];

		let line = 0;
		let character = 0;
		for (let i = 0; i < data.length; i += 5) {
			const deltaLine = data[i]!;
			const deltaStart = data[i + 1]!;
			const length = data[i + 2]!;
			const typeIndex = data[i + 3]!;
			const modifierBits = data[i + 4]!;

			line += deltaLine;
			character = deltaLine === 0 ? character + deltaStart : deltaStart;

			result.push({
				text: (lines[line] ?? '').slice(character, character + length),
				type: SEMANTIC_TOKENS_LEGEND.tokenTypes[typeIndex]!,
				modifiers: SEMANTIC_TOKENS_LEGEND.tokenModifiers.filter(
					(_, index) => (modifierBits & (1 << index)) !== 0
				)
			});
		}
		return result;
	}

	it('distinguishes headers, structs, controls and parser states', () => {
		const source = program(`
parser MyParser(packet_in packet, out headers hdr) {
    state start { transition parse_ethernet; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}
control MyIngress(inout headers hdr) { apply { } }`);
		const tokens = decode(source);

		const find = (text: string) => tokens.filter((t) => t.text === text);

		assert.ok(
			find('ethernet_t').some((t) => t.type === 'type' && t.modifiers.includes('header')),
			'ethernet_t should be a header type'
		);
		assert.ok(
			find('headers').some((t) => t.type === 'type' && t.modifiers.includes('structType')),
			'headers should be a struct type'
		);
		assert.ok(
			find('MyIngress').some((t) => t.type === 'class'),
			'MyIngress should be a class'
		);
		assert.ok(
			find('parse_ethernet').some((t) => t.type === 'parserState'),
			'parse_ethernet should be a parser state'
		);
		assert.ok(
			find('accept').some((t) => t.type === 'parserState'),
			'accept should be a parser state'
		);
	});

	it('marks standard library symbols with defaultLibrary', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) { apply { } }`);
		const tokens = decode(source);
		const stdlib = tokens.find((t) => t.text === 'standard_metadata_t');
		assert.ok(stdlib?.modifiers.includes('defaultLibrary'));
	});

	it('marks parameter directions', () => {
		const source = program(`
control C(inout headers hdr) { apply { } }`);
		const tokens = decode(source);
		const hdr = tokens.find((t) => t.text === 'hdr' && t.type === 'parameter');
		assert.ok(hdr?.modifiers.includes('inout'));
	});

	it('leaves code excluded by the preprocessor to the inactive ranges', () => {
		const tokens = decode('#if 0\nheader dead_t { }\n#endif\nheader live_t { }');
		assert.ok(!tokens.some((t) => t.type === 'comment'));
	});
});
