import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { createHighlighterCore, type HighlighterCore } from 'shiki/core';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';
import darkPlus from 'shiki/themes/dark-plus.mjs';

// The TextMate grammar colours the file before the server answers, and
// everything the server does not classify. The colours follow docs/architecture/language.md.
const grammar = JSON.parse(readFileSync('language/p4.tmLanguage.json', 'utf8'));
let highlighter: HighlighterCore;

// Dark+ colours, named by the C++ idea each P4 construct borrows.
const NUMBER = '#B5CEA8';
const KEYWORD = '#569CD6';
const OBJECT = '#9CDCFE';
const FUNCTION = '#DCDCAA';
const CONSTANT = '#4FC1FF';
const TYPE = '#4EC9B0';

/** The colours of every token in `word`, at its first occurrence. */
function coloursOf(source: string, word: string): string[] {
	const lang = 'p4';
	for (const line of highlighter.codeToTokensBase(source, { lang, theme: 'dark-plus' })) {
		const text = line.map((t) => t.content).join('');
		const start = text.search(new RegExp(`\\b${word}\\b`));
		if (start === -1) {
			continue;
		}
		let at = 0;
		const colours = new Set<string>();
		for (const token of line) {
			if (at < start + word.length && at + token.content.length > start) {
				colours.add(token.color!.toUpperCase());
			}
			at += token.content.length;
		}
		return [...colours];
	}
	throw new Error(`no ${word} in ${source}`);
}

describe('TextMate grammar', () => {
	before(async () => {
		highlighter = await createHighlighterCore({
			themes: [darkPlus],
			langs: [{ ...grammar, name: 'p4' }],
			engine: createOnigurumaEngine(import('shiki/wasm'))
		});
	});

	const table =
		'control C() { table dmac { key = { h.a: exact; } actions = { fwd; } size = 4; } apply { dmac.apply(); } }';
	const parser =
		'parser P() { state start { transition select(x) { 1: parse_a; default: accept; } } state parse_a { transition accept; } }';

	for (const [what, source, word, colour] of [
		['a sized literal is one number', 'const bit<8> X = 32w16;', '32w16', NUMBER],
		['`key` in a table is a keyword', table, 'key', KEYWORD],
		['`actions` in a table is a keyword', table, 'actions', KEYWORD],
		['`size` in a table is a property', table, 'size', OBJECT],
		['a table name is an object', table, 'dmac', OBJECT],
		['a match kind is a constant', table, 'exact', CONSTANT],
		['a state name reads like a function', parser, 'parse_a', FUNCTION],
		['`accept` reads like a function', 'parser P() { state s { transition accept; } }', 'accept', FUNCTION],
		["a typedef's base type is a keyword", 'typedef bit<9> port_t;', 'bit', KEYWORD],
		['a typedef names a type', 'typedef bit<9> port_t;', 'port_t', TYPE]
	] as const) {
		it(what, () => assert.deepEqual(coloursOf(source, word), [colour]));
	}

	// Each block below has its own grammar rule, which must still colour a directive inside it.
	const inside = (body: string): string => `#ifdef FLAG\n${body}\n#endif`;
	for (const [block, source] of [
		['a table', 'control C() { table t {\n' + inside('size = 4;') + '\n} apply { } }'],
		['a key', 'control C() { table t { key = {\n' + inside('h.a: exact;') + '\n} } apply { } }'],
		['actions', 'control C() { table t { actions = {\n' + inside('fwd;') + '\n} } apply { } }'],
		['entries', 'control C() { table t { const entries = {\n' + inside('1: fwd();') + '\n} } apply { } }'],
		[
			'a select',
			'parser P() { state s { transition select(x) {\n' + inside('1: accept;') + '\ndefault: accept; } } }'
		]
	] as const) {
		it(`#ifdef inside ${block} is coloured as a directive`, () => {
			assert.deepEqual(coloursOf(source, 'ifdef'), coloursOf(inside('const bit<8> X = 1;'), 'ifdef'));
		});
	}
});
