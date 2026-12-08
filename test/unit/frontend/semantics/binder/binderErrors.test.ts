import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeSource, errorsOf } from '../../../../helpers/analyze.js';

describe('binder errors', () => {
	it('reads an error constant through `error`', () => {
		const source = `
			#include <core.p4>
			error { BadHeader }
			parser P(packet_in packet) {
				state start {
					verify(true, error.BadHeader);
					transition accept;
				}
			}`;
		assert.deepEqual(errorsOf(analyzeSource(source)), []);
	});

	it('reports `verify` outside a parser', () => {
		const source = `
			#include <core.p4>
			control C() { apply { verify(true, error.NoError); } }`;
		assert.deepEqual(errorsOf(analyzeSource(source)), ['`verify` can only be called in parsers.']);
	});

	it('overloads a package by its number of parameters', () => {
		const source = `
			control C();
			package Top(C a);
			package Top(C a, C b);`;
		assert.deepEqual(errorsOf(analyzeSource(source)), []);
	});

	it('calls a built-in method that a field is named after', () => {
		const source = `
			header H { bit<32> isValid; }
			control C(inout H h) {
				apply {
					if (h.isValid()) { h.isValid = 1; }
				}
			}`;
		assert.deepEqual(errorsOf(analyzeSource(source)), []);
	});

	it('still reports a field called as a method', () => {
		const source = `
			header H { bit<32> f; }
			control C(inout H h) { apply { h.f(); } }`;
		assert.equal(errorsOf(analyzeSource(source)).length, 1);
	});
});
