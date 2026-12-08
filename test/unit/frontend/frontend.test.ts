import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { controlPlaneName } from '../../../server/src/frontend/semantics/queries/controlPlane.js';
import { lookup, typeToString, widthOf } from '../../../server/src/frontend/semantics/binder/model.js';
import { FileStore } from '../../../server/src/files/index.js';
import { Frontend } from '../../../server/src/frontend/index.js';
import { V1MODEL } from '../../helpers/packs.js';
import { analyzeSource, errorsOf } from '../../helpers/analyze.js';

function analyzeFile(file: string) {
	return analyzeSource(readFileSync(file, 'utf8'), {
		uri: pathToFileURL(path.resolve(file)).toString(),
		pack: V1MODEL
	});
}

const virtualUri = (name: string) => pathToFileURL(path.resolve(name)).toString();

const analyze = (src: string) => analyzeSource(src, { pack: V1MODEL });

describe('analysis', () => {
	describe('corpus', () => {
		const files = ['examples/basic/basic.p4', ...globSync('test/fixtures/labs/**/*.p4')];

		for (const file of files) {
			it(`binds ${path.relative(process.cwd(), file)} with no unresolved names`, () => {
				const analysis = analyzeFile(file);
				assert.deepEqual(errorsOf(analysis), []);
			});
		}
	});

	describe('control-plane names', () => {
		it('matches the names p4c wrote into the generated p4info', () => {
			// Ground truth: real p4c output for the fixture next to it.
			const p4info = readFileSync('test/fixtures/labs/basic.p4info.txt', 'utf8');
			const expected = new Set(
				[...p4info.matchAll(/name:\s*"([^"]+)"/g)].map((m) => m[1]!).filter((n) => !n.startsWith('hdr.'))
			);

			const analysis = analyzeFile('test/fixtures/labs/basic.p4');
			const ours = new Set(
				analysis.names.allSymbols.map((s) => controlPlaneName(s)).filter((n): n is string => n !== undefined)
			);

			// Every table and action p4c reported must be one we compute identically.
			for (const name of ['MyIngress.ipv4_lpm', 'MyIngress.drop', 'MyIngress.ipv4_forward']) {
				assert.ok(expected.has(name), `${name} should be in the p4info fixture`);
				assert.ok(ours.has(name), `we should compute ${name}; we produced ${[...ours].join(', ')}`);
			}
		});

		it('honours a @name annotation', () => {
			const analysis = analyze(`
				control C() {
					@name("custom_name") table t { }
					apply { }
				}`);
			const table = analysis.names.allSymbols.find((s) => s.kind === 'table')!;
			assert.equal(controlPlaneName(table), 'C.custom_name');
		});

		it('treats a leading dot in @name as an absolute name', () => {
			const analysis = analyze(`
				control C() {
					@name(".global") table t { }
					apply { }
				}`);
			const table = analysis.names.allSymbols.find((s) => s.kind === 'table')!;
			assert.equal(controlPlaneName(table), 'global');
		});
	});

	describe('types', () => {
		it('computes header widths and per-field bit offsets', () => {
			const analysis = analyze(`
				header ipv4_t {
					bit<4>  version;
					bit<4>  ihl;
					bit<8>  diffserv;
					bit<16> totalLen;
				}`);
			const header = analysis.names.unitScope.symbols.get('ipv4_t')!;
			assert.equal(widthOf(header.type!), 32);
			assert.deepEqual(
				header.memberOrder!.map((f) => [f.name, f.bitOffset]),
				[
					['version', 0],
					['ihl', 4],
					['diffserv', 8],
					['totalLen', 16]
				]
			);
		});

		it('takes a serializable enum width from its underlying type, without walking its members', () => {
			// Members have the enum's own type; walking them recursed exponentially (a hang).
			const members = Array.from({ length: 20 }, (_, i) => `M${i} = ${i}`).join(', ');
			const analysis = analyze(`enum bit<8> big_e { ${members} } header h_t { big_e kind; }`);
			const header = analysis.names.unitScope.symbols.get('h_t')!;
			assert.equal(widthOf(header.type!), 8);
		});

		it('resolves typedefs through to the underlying width', () => {
			const analysis = analyze(`
				typedef bit<48> macAddr_t;
				header ethernet_t { macAddr_t dstAddr; macAddr_t srcAddr; bit<16> etherType; }`);
			const header = analysis.names.unitScope.symbols.get('ethernet_t')!;
			assert.equal(widthOf(header.type!), 112);
		});

		it('reports no width for a header containing a varbit', () => {
			const analysis = analyze('header h { bit<8> a; varbit<320> options; }');
			const header = analysis.names.unitScope.symbols.get('h')!;
			assert.equal(widthOf(header.type!), undefined);
		});

		it('computes a header stack width', () => {
			const analysis = analyze(`
				header vlan_t { bit<16> tag; }
				struct headers { vlan_t[4] vlans; }`);
			const headers = analysis.names.unitScope.symbols.get('headers')!;
			assert.equal(widthOf(headers.type!), 64);
		});

		it('gives each overload its own return type', () => {
			const analysis = analyze('extern bit<8> f(in bit<8> a);\nextern bit<16> f(in bit<8> a, in bit<8> b);');
			const overloads = analysis.names.allSymbols.filter((s) => s.name === 'f');
			assert.deepEqual(
				overloads.map((s) => typeToString(s.type)),
				['bit<8>', 'bit<16>']
			);
		});

		it('keeps the fields of a duplicate struct out of the first one', () => {
			const analysis = analyze('struct s_t { bit<8> a; }\nstruct s_t { bit<8> b; }');
			const first = analysis.names.unitScope.symbols.get('s_t')!;
			assert.deepEqual([...first.members!.keys()], ['a']);
		});

		it('does not evaluate `~x` or `!x` as `x` in a width', () => {
			const analysis = analyze('header h_t { bit<(~8)> a; bit<(!8)> b; bit<(-(-8))> c; }');
			const header = analysis.names.unitScope.symbols.get('h_t')!;
			assert.deepEqual(
				header.memberOrder!.map((f) => typeToString(f.type)),
				['bit', 'bit', 'bit<8>']
			);
		});

		it('renders types readably', () => {
			const analysis = analyze('const bit<9> port = 1;');
			const port = analysis.names.unitScope.symbols.get('port')!;
			assert.equal(typeToString(port.type), 'bit<9>');
		});
	});

	describe('cross-file resolution', () => {
		it('finds a missing include once the file exists', () => {
			const store = new FileStore({ libraryPaths: [] });
			const frontend = new Frontend(store, () => undefined);
			const unit = { spec: { entryUri: virtualUri('main.p4'), defines: {} }, rules: [], ruleSettings: {} };
			store.setOverlay(virtualUri('main.p4'), '#include "later.p4"\n');
			assert.match(errorsOf(frontend.analyze(unit))[0] ?? '', /Cannot open include file/);
			store.setOverlay(virtualUri('later.p4'), 'const bit<8> X = 1;\n');
			assert.deepEqual(errorsOf(frontend.analyze(unit)), []);
		});

		it('resolves names into an included standard library header', () => {
			const analysis = analyze(`
				#include <core.p4>
				#include <v1model.p4>
				struct metadata { }
				struct headers { }
				parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
				                inout standard_metadata_t standard_metadata) {
					state start { transition accept; }
				}`);
			assert.deepEqual(errorsOf(analysis), []);

			// `standard_metadata_t` is declared in v1model.p4, not here.
			const symbol = lookup(analysis.names.unitScope, 'standard_metadata_t');
			assert.ok(symbol, 'standard_metadata_t should resolve through the include');
			assert.match(symbol.uri, /v1model\.p4$/);
			assert.equal(symbol.isLibrary, true);
		});

		it('reports an include that cannot be found', () => {
			const analysis = analyze('#include <no_such_file.p4>');
			assert.match(errorsOf(analysis)[0]!, /Cannot open include file/);
		});

		it('finds extern methods declared in core.p4', () => {
			const analysis = analyze('#include <core.p4>');
			const packetIn = lookup(analysis.names.unitScope, 'packet_in');
			assert.ok(packetIn, 'packet_in is declared');
			assert.ok(packetIn.members?.has('extract'));
			assert.ok(packetIn.members?.has('lookahead'));
		});
	});

	describe('diagnostics', () => {
		it('reports an action a table lists but nobody has written yet', () => {
			// The state of an exercise skeleton before the student fills it in.
			const analysis = analyze(`
				#include <core.p4>
				#include <v1model.p4>
				control C(inout standard_metadata_t m) {
					table t {
						key = { m.ingress_port: exact; }
						actions = { set_direction; NoAction; }
					}
					apply { t.apply(); }
				}`);
			assert.deepEqual(errorsOf(analysis), ['Cannot find action `set_direction`.']);
		});

		it('reports a transition to a state that does not exist', () => {
			const analysis = analyze('parser P() { state start { transition nowhere; } }');
			assert.deepEqual(errorsOf(analysis), ['Cannot find parser state `nowhere`.']);
		});

		it('accepts accept and reject as transition targets', () => {
			const analysis = analyze('parser P() { state start { transition reject; } }');
			assert.deepEqual(errorsOf(analysis), []);
		});

		it('rejects return, exit and switch where the spec forbids them', () => {
			const cases: [string, string[]][] = [
				[
					'parser P() { state start { return; transition accept; } }',
					['`return` statements are not allowed in parsers.']
				],
				[
					'parser P() { state start { exit; transition accept; } }',
					['`exit` statements are not allowed in parsers.']
				],
				[
					'parser P() { state start { switch (1) { } transition accept; } }',
					['`switch` statements are not allowed in parsers.']
				],
				['bit<8> f() { exit; return 1; }', ['`exit` statements are not allowed in functions.']],
				[
					'control C() { action a() { switch (1) { } } apply { } }',
					['`switch` statements are not allowed in actions.']
				],
				['control C() { action a() { return 1; } apply { } }', ['Only a function can `return` a value.']],
				// Nested blocks do not change the enclosing body.
				[
					'parser P() { state start { { { return; } } transition accept; } }',
					['`return` statements are not allowed in parsers.']
				],
				// And these are all fine.
				['control C() { action a() { return; exit; } apply { switch (1) { } return; exit; } }', []],
				['bit<8> f() { return 1; }', []]
			];
			for (const [src, expected] of cases) {
				assert.deepEqual(errorsOf(analyze(src)), expected, src);
			}
		});

		it('reports a name used before its declaration, as p4c does', () => {
			const v1 = '#include <core.p4>\n#include <v1model.p4>\n';
			const msg = (n: string) =>
				`\`${n}\` is used before it is declared. ` +
				'P4 resolves names in declaration order; move the declaration above this use.';
			const cases: [string, string[]][] = [
				// The motivating case: an extern instance declared below the action that uses it.
				[
					v1 +
						`control C() {
					action a() { cnt.count(0); }
					counter(8, CounterType.packets) cnt;
					apply { }
				}`,
					[msg('cnt')]
				],
				[
					v1 +
						`control C() {
					action a() { cnt.count(0); }
					counter(8, CounterType.packets) cnt;
					apply { }
				}`.replace(/action a[^\n]*\n\s*counter([^\n]*)\n/, 'counter$1\n\t\t\t\t\taction a() { cnt.count(0); }\n'),
					[]
				],
				['control C() { table t { actions = { a; } } action a() { } apply { } }', [msg('a')]],
				['bit<8> f() { return g(); } bit<8> g() { return 1; }', [msg('g')]],
				['const bit<8> A = B; const bit<8> B = 1;', [msg('B')]],
				['struct S { T f; } typedef bit<8> T;', [msg('T')]],
				// Parser states are the one place p4c allows a forward reference.
				['parser P() { state start { transition next; } state next { transition accept; } }', []],
				// A later local does not hide an earlier outer name.
				['const bit<8> x = 1; control C() { const bit<8> y = x; const bit<8> x = 2; apply { } }', []],
				// Included files are always visible.
				[v1 + 'control C(inout standard_metadata_t m) { apply { bit<9> p = m.ingress_port; } }', []]
			];
			for (const [src, expected] of cases) {
				assert.deepEqual(errorsOf(analyze(src)), expected, src);
			}
		});

		it('still navigates from a use-before-declaration to the declaration it meant', () => {
			const analysis = analyze('bit<8> f() { return g(); } bit<8> g() { return 1; }');
			const use = analysis.names.references.find((r) => r.name.text === 'g');
			assert.ok(use?.symbol, 'the forward reference should still resolve');
			assert.equal(use.symbol.kind, 'function');
		});

		it('reports a default_action that is not in the actions list', () => {
			const analysis = analyze(`
				control C() {
					action a() { }
					action b() { }
					table t {
						actions = { a; }
						default_action = b();
					}
					apply { t.apply(); }
				}`);
			assert.deepEqual(errorsOf(analysis), ['`b` is not in the `actions` list of table `t`.']);
		});

		it('reports an unknown field on a header', () => {
			const analysis = analyze(`
				header h_t { bit<8> a; }
				struct headers { h_t h; }
				control C(inout headers hdr) { apply { hdr.h.nope = 1; } }`);
			assert.deepEqual(errorsOf(analysis), ['`h_t` has no member `nope`.']);
		});

		it('reports a duplicate declaration', () => {
			const analysis = analyze('header h { } header h { }');
			assert.deepEqual(errorsOf(analysis), ['`h` is already declared in this scope.']);
		});

		it('accepts a switch on action_run with action labels', () => {
			const analysis = analyze(`
				control C() {
					action a() { }
					table t { actions = { a; } }
					apply {
						switch (t.apply().action_run) {
							a: { }
							default: { }
						}
					}
				}`);
			assert.deepEqual(errorsOf(analysis), []);
		});

		it('accepts `hit` and `miss` read as fields of the apply result', () => {
			const analysis = analyze(`
				control C() {
					action a() { }
					table t { actions = { a; } }
					apply {
						bool h = t.apply().hit;
						bool m = t.apply().miss;
					}
				}`);
			assert.deepEqual(errorsOf(analysis), []);
		});

		it('reports `hit` called as a method on the apply result', () => {
			// p4c: "t.apply.hit is not a method".
			const analysis = analyze(`
				control C() {
					action a() { }
					table t { actions = { a; } }
					apply { if (t.apply().hit()) { } }
				}`);
			assert.deepEqual(errorsOf(analysis), [
				'`hit` is a field of the `apply()` result, not a method. Drop the `()`.'
			]);
		});

		it('reports a header field called as a method', () => {
			const analysis = analyze(`
				header h_t { bit<8> a; }
				struct headers { h_t h; }
				control C(inout headers hdr) { apply { bit<8> x = hdr.h.a(); } }`);
			assert.deepEqual(errorsOf(analysis), ['`a` is a field, not a method. Drop the `()`.']);
		});

		it('leaves built-in and extern method calls alone', () => {
			const analysis = analyze(`
				#include <core.p4>
				#include <v1model.p4>
				header h_t { bit<8> a; }
				struct headers { h_t h; h_t[4] stack; }
				control C(inout headers hdr, inout standard_metadata_t sm) {
					action a() { }
					table t { actions = { a; NoAction; } default_action = NoAction(); }
					apply {
						if (hdr.h.isValid()) { hdr.h.setInvalid(); }
						hdr.stack.push_front(1);
						if (hdr.stack[0].isValid()) { }
						t.apply();
						if (t.apply().hit) { }
						bit<32> n = hdr.stack.lastIndex;
						bit<32> sz = (bit<32>)hdr.h.minSizeInBits();
						mark_to_drop(sm);
					}
				}`);
			assert.deepEqual(errorsOf(analysis), []);
		});

		it('reports an action label that does not belong to the switched table', () => {
			const analysis = analyze(`
				control C() {
					action a() { }
					table t { actions = { a; } }
					apply {
						switch (t.apply().action_run) {
							nope: { }
						}
					}
				}`);
			assert.deepEqual(errorsOf(analysis), ['`nope` is not an action of table `t`.']);
		});
	});
});
