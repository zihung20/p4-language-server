import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lex } from '../../../../../../server/src/frontend/syntax/unit/lexer/lexer.js';
import {
	integerOf,
	KEYWORDS,
	PUNCTUATION,
	T,
	TOKEN_NAMES,
	type IntegerValue
} from '../../../../../../server/src/frontend/syntax/unit/lexer/token.js';

function kinds(src: string): T[] {
	return lex(src)
		.tokens.map((t) => t.kind)
		.filter((k) => k !== T.EOF);
}

function intValue(src: string): IntegerValue {
	const token = lex(src).tokens[0]!;
	assert.equal(token.kind, T.Integer, `expected an integer literal for ${src}`);
	return integerOf(token);
}

describe('lexer', () => {
	it('lexes the reserved keywords as keywords', () => {
		assert.deepEqual(kinds('header struct parser control action table state transition select'), [
			T.Header,
			T.Struct,
			T.Parser,
			T.Control,
			T.Action,
			T.Table,
			T.State,
			T.Transition,
			T.Select
		]);
	});

	it('treats contextual keywords as identifiers', () => {
		// `key`, `actions`, `exact` and friends are not reserved; the spec allows
		// them as ordinary identifiers, so only the parser may treat them specially.
		assert.deepEqual(kinds('key actions size default_action exact lpm accept reject'), [
			T.Identifier,
			T.Identifier,
			T.Identifier,
			T.Identifier,
			T.Identifier,
			T.Identifier,
			T.Identifier,
			T.Identifier
		]);
	});

	it("lexes `_` as the don't-care token, not an identifier", () => {
		assert.deepEqual(kinds('_ _x x_'), [T.Underscore, T.Identifier, T.Identifier]);
	});

	it('decodes every integer literal form in the spec', () => {
		assert.deepEqual(intValue('42'), { signed: false, value: 42n });
		assert.deepEqual(intValue('0xFF'), { signed: false, value: 255n });
		assert.deepEqual(intValue('0o777'), { signed: false, value: 511n });
		assert.deepEqual(intValue('0b1010'), { signed: false, value: 10n });
		assert.deepEqual(intValue('0d99'), { signed: false, value: 99n });
		assert.deepEqual(intValue('1_000_000'), { signed: false, value: 1000000n });
		assert.deepEqual(intValue('8w0xFF'), { width: 8, signed: false, value: 255n });
		assert.deepEqual(intValue('32w0xdead_beef'), { width: 32, signed: false, value: 0xdeadbeefn });
		assert.deepEqual(intValue('16s10'), { width: 16, signed: true, value: 10n });
		assert.deepEqual(intValue('16s-10'), { width: 16, signed: true, value: -10n });
		assert.deepEqual(intValue('8w0b1010_1010'), { width: 8, signed: false, value: 170n });
	});

	it('lexes the saturating and concatenation operators', () => {
		assert.deepEqual(kinds('|+| |-| ++ &&& .. >> <<'), [
			T.PlusSat,
			T.MinusSat,
			T.PlusPlus,
			T.Mask,
			T.DotDot,
			T.Shr,
			T.Shl
		]);
	});

	it('attaches comments as leading trivia rather than dropping them', () => {
		const { tokens } = lex('/** doc */ // line\nheader');
		const header = tokens[0]!;
		assert.equal(header.kind, T.Header);
		assert.deepEqual(
			header.leading.map((t) => t.kind),
			['doc-comment', 'whitespace', 'line-comment', 'whitespace']
		);
	});

	it('lexes a preprocessor directive as one token, continuations included', () => {
		const { tokens } = lex('#define X \\\n  42\nheader');
		assert.equal(tokens[0]!.kind, T.Directive);
		assert.equal(tokens[0]!.text, '#define X \\\n  42');
		assert.equal(tokens[1]!.kind, T.Header);
	});

	it('only treats `#` at the start of a line as a directive', () => {
		const { tokens } = lex('a # b');
		assert.notEqual(tokens[1]!.kind, T.Directive);
	});

	it('is lossless: token text plus trivia reconstructs the source', () => {
		const src = '/* c */ header ethernet_t {\n  bit<48> dstAddr; // mac\n}\n';
		const { tokens } = lex(src);
		let rebuilt = '';
		for (const token of tokens) {
			for (const trivia of token.leading) {
				rebuilt += trivia.text;
			}
			rebuilt += token.text;
		}
		assert.equal(rebuilt, src);
	});

	it('names every token kind, and lexes each spelling to its kind', () => {
		const allKinds = Object.values(T).filter((k): k is T => typeof k === 'number');
		assert.deepEqual(
			allKinds.filter((k) => !TOKEN_NAMES.has(k)),
			[]
		);
		for (const [spelling, kind] of [...KEYWORDS, ...PUNCTUATION]) {
			assert.deepEqual(kinds(spelling), [kind], spelling);
			assert.equal(TOKEN_NAMES.get(kind), spelling);
		}
	});

	it('reports unterminated constructs without throwing', () => {
		assert.equal(lex('/* unterminated').problems.length, 1);
		assert.equal(lex('"unterminated').problems.length, 1);
	});
});
