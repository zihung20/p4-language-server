import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preprocess } from '../../../server/src/preproc/preprocessor.js';
import { T } from '../../../server/src/lexer/token.js';

function texts(src: string): string[] {
	return preprocess(src)
		.tokens.filter((t) => t.kind !== T.EOF)
		.map((t) => t.text);
}

describe('preprocessor', () => {
	it('records includes instead of splicing them', () => {
		const result = preprocess('#include <core.p4>\n#include "local.p4"\nheader h { }');
		assert.deepEqual(
			result.includes.map((i) => [i.target, i.system]),
			[
				['core.p4', true],
				['local.p4', false]
			]
		);
		// The file's own tokens are untouched, so their positions stay exact.
		assert.deepEqual(texts('#include <core.p4>\nheader'), ['header']);
	});

	it('points a target span at the include text, for go-to-definition', () => {
		const src = '#include <core.p4>';
		const { targetSpan } = preprocess(src).includes[0]!;
		assert.equal(src.slice(targetSpan.start, targetSpan.end), 'core.p4');
	});

	it('expands object-like macros', () => {
		assert.deepEqual(texts('#define WIDTH 48\nbit<WIDTH> a;'), ['bit', '<', '48', '>', 'a', ';']);
	});

	it('expands function-like macros', () => {
		assert.deepEqual(texts('#define TWICE(x) ((x) + (x))\nTWICE(3);'), ['(', '(', '3', ')', '+', '(', '3', ')', ')', ';']);
	});

	it('reports expanded tokens at the invocation site, not the definition', () => {
		const src = '#define WIDTH 48\nbit<WIDTH> a;';
		const token = preprocess(src).tokens.find((t) => t.text === '48')!;
		assert.equal(src.slice(token.span.start, token.span.end), 'WIDTH');
		assert.equal(token.expandedFrom?.macro, 'WIDTH');
		// The provenance points at the `#define`, so hover can show the body.
		assert.equal(src.slice(token.expandedFrom!.definedAt.start, token.expandedFrom!.definedAt.end), 'WIDTH');
	});

	it('does not loop on self-referential macros', () => {
		assert.deepEqual(texts('#define A A + 1\nA;'), ['A', '+', '1', ';']);
		assert.deepEqual(texts('#define A B\n#define B A\nA;'), ['A', ';']);
	});

	it('leaves a function-like macro alone when it is not called', () => {
		assert.deepEqual(texts('#define F(x) x\nF;'), ['F', ';']);
	});

	it('evaluates #ifdef and #ifndef', () => {
		assert.deepEqual(texts('#define X\n#ifdef X\nyes\n#else\nno\n#endif'), ['yes']);
		assert.deepEqual(texts('#ifndef X\nyes\n#else\nno\n#endif'), ['yes']);
	});

	it('evaluates #if expressions with defined(), arithmetic and comparisons', () => {
		assert.deepEqual(texts('#if 1 + 1 == 2\nyes\n#endif'), ['yes']);
		assert.deepEqual(texts('#define V 3\n#if V > 2 && defined(V)\nyes\n#endif'), ['yes']);
		assert.deepEqual(texts('#if defined(NOPE)\nno\n#endif'), []);
		// An undefined identifier is 0, as in C.
		assert.deepEqual(texts('#if NOPE\nno\n#else\nyes\n#endif'), ['yes']);
	});

	it('takes only the first true branch of an #if/#elif chain', () => {
		assert.deepEqual(texts('#if 0\na\n#elif 1\nb\n#elif 1\nc\n#else\nd\n#endif'), ['b']);
	});

	it('handles nested conditionals', () => {
		assert.deepEqual(texts('#if 1\n#if 0\na\n#else\nb\n#endif\n#else\n#if 1\nc\n#endif\n#endif'), ['b']);
	});

	it('reports inactive regions so the editor can grey them out', () => {
		const src = '#if 0\ndead\n#endif\nlive';
		const { inactiveRanges } = preprocess(src);
		assert.equal(inactiveRanges.length, 1);
		assert.match(src.slice(inactiveRanges[0]!.start, inactiveRanges[0]!.end), /dead/);
	});

	it('flags an unterminated conditional', () => {
		const { diagnostics } = preprocess('#if 1\nheader h { }');
		assert.equal(diagnostics.length, 1);
		assert.match(diagnostics[0]!.message, /#endif/);
	});

	it('flags a stray #endif and #else', () => {
		assert.match(preprocess('#endif').diagnostics[0]!.message, /without a matching/);
		assert.match(preprocess('#if 1\n#else\n#else\n#endif').diagnostics[0]!.message, /after `#else`/);
	});

	it('degrades rather than failing on a wrong-arity macro call', () => {
		const result = preprocess('#define F(a,b) a\nF(1);');
		assert.match(result.diagnostics[0]!.message, /expects 2 argument/);
		// The call is left as written so the parser still sees something sensible.
		assert.deepEqual(
			result.tokens.filter((t) => t.kind !== T.EOF).map((t) => t.text),
			['F', '(', '1', ')', ';']
		);
	});

	it('ignores directives inside an inactive branch', () => {
		assert.deepEqual(texts('#if 0\n#define X 1\n#endif\n#ifdef X\nyes\n#else\nno\n#endif'), ['no']);
	});

	it('handles #undef', () => {
		assert.deepEqual(texts('#define X 1\n#undef X\n#ifdef X\nyes\n#else\nno\n#endif'), ['no']);
	});
});
