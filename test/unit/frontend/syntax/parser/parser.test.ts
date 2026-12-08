import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { preprocess } from '../../../../../server/src/frontend/syntax/unit/preproc/preprocessor.js';
import { parse } from '../../../../../server/src/frontend/syntax/parser/parser.js';
import type * as ast from '../../../../../server/src/frontend/syntax/ast/ast.js';
import { expectKind } from '../../../../helpers/nodes.js';

function parseSource(src: string) {
	const pre = preprocess(src);
	return { ...parse(pre.tokens), preproc: pre };
}

function parseOk(src: string): ast.Program {
	const { program, errors } = parseSource(src);
	assert.deepEqual(
		errors.map((e) => e.message),
		[],
		'expected no parse errors'
	);
	return program;
}

function firstDecl<K extends ast.Decl['kind']>(src: string, kind: K) {
	return expectKind(parseOk(src).declarations[0], kind);
}

function findFunction(program: ast.Program): ast.FunctionDecl | undefined {
	const decl = program.declarations[0]!;
	return decl.kind === 'ExternObjectDecl' ? decl.methods[0] : expectKind(decl, 'FunctionDecl');
}

describe('parser', () => {
	describe('corpus', () => {
		// tna.p4 and t2na.p4 stop with #error unless their pack's __TARGET_TOFINO__ is set.
		const headers = globSync('packs/*/p4include/**/*.p4').filter((f) => !/[/\\]t2?na\.p4$/.test(f));
		const files = [...headers, ...globSync('examples/**/*.p4'), ...globSync('test/fixtures/**/*.p4')];

		it('finds a corpus to parse', () => {
			assert.ok(files.length >= 16, `expected a real corpus, found ${files.length} files`);
		});

		for (const file of files) {
			it(`parses ${file} without errors`, () => {
				const text = readFileSync(file, 'utf8');
				const pre = preprocess(text);
				const { errors } = parse(pre.tokens);
				const preErrors = pre.problems.filter((d) => d.severity === 'error');
				assert.deepEqual(
					[...preErrors, ...errors].map((e) => {
						const line = text.slice(0, e.span.start).split('\n').length;
						return `${file}:${line}: ${e.message}`;
					}),
					[]
				);
			});
		}
	});

	describe('types', () => {
		it('does not mistake the closing `>` of a width for a comparison', () => {
			const decl = firstDecl('const bit<48> x = 0;', 'ConstDecl');
			const type = expectKind(decl.type, 'BaseType');
			assert.equal(type.name, 'bit');
			assert.equal(type.size?.kind, 'IntLiteral');
		});

		it('splits `>>` when two generics close at once', () => {
			const decl = firstDecl('register<bit<32>>(1024) r;', 'InstantiationDecl');
			assert.equal(expectKind(decl.type, 'SpecializedType').args[0]?.kind, 'BaseType');
		});

		it('parses header stacks', () => {
			const decl = firstDecl(
				'header_union u { }\nstruct h { vlan_t[4] vlans; }'.split('\n')[1]!,
				'StructLikeDecl'
			);
			assert.equal(decl.fields[0]!.type.kind, 'HeaderStackType');
		});

		it('spans a `void` return type over the `void` keyword only', () => {
			const sources = ['@pure extern void f();', 'extern E { @pure void m(); }', '@pure void g() { }'];
			for (const src of sources) {
				const fn = findFunction(parseOk(src))!;
				const { span } = fn.returnType!;
				assert.equal(src.slice(span.start, span.end), 'void', src);
			}
		});

		it('parses a width given as a macro-expanded constant name', () => {
			const decl = firstDecl('const bit<WIDTH> x = 0;', 'ConstDecl');
			assert.equal(expectKind(decl.type, 'BaseType').size?.kind, 'NameExpr');
		});
	});

	describe('parser states', () => {
		const src = `
			parser P(packet_in packet, out headers hdr) {
				state start { transition parse_ethernet; }
				state parse_ethernet {
					packet.extract(hdr.ethernet);
					transition select(hdr.ethernet.etherType) {
						0x0800: parse_ipv4;
						0x1212 &&& 0xffff: parse_tunnel;
						1 .. 10: parse_range;
						default: accept;
					}
				}
				state parse_ipv4 { transition accept; }
			}`;

		it('records the transition target of a plain transition', () => {
			const parser = firstDecl(src, 'ParserDecl');
			assert.equal(parser.states[0]!.transition!.target!.text, 'parse_ethernet');
		});

		it('records select keys, arms and their target states', () => {
			const parser = firstDecl(src, 'ParserDecl');
			const select = parser.states[1]!.transition!.select!;
			assert.equal(select.keys.length, 1);
			assert.deepEqual(
				select.cases.map((c) => c.target.text),
				['parse_ipv4', 'parse_tunnel', 'parse_range', 'accept']
			);
			assert.deepEqual(
				select.cases.map((c) => c.keyset[0]!.kind),
				['IntLiteral', 'MaskExpr', 'RangeExpr', 'DefaultExpr']
			);
			assert.deepEqual(
				select.cases.map((c) => c.isDefault),
				[false, false, false, true]
			);
		});

		it('parses a tuple keyset', () => {
			const parser = firstDecl(
				`parser P() {
					state start {
						transition select(a, b) {
							(1, _): s1;
							(_, _): accept;
						}
					}
				}`,
				'ParserDecl'
			);
			const cases = parser.states[0]!.transition!.select!.cases;
			assert.equal(cases[0]!.keyset.length, 2);
			assert.equal(cases[0]!.keyset[1]!.kind, 'DontCareExpr');
			assert.equal(cases[1]!.isDefault, true);
		});
	});

	describe('tables', () => {
		const table = `
			control C() {
				table ipv4_lpm {
					key = {
						hdr.ipv4.dstAddr: lpm;
					}
					actions = {
						ipv4_forward;
						drop;
						NoAction;
					}
					size = 1024;
					default_action = NoAction();
					const entries = {
						32w0x0a000101 : ipv4_forward(1);
					}
				}
				apply { ipv4_lpm.apply(); }
			}`;

		it('parses every table property kind', () => {
			const control = firstDecl(table, 'ControlDecl');
			const decl = expectKind(control.locals[0], 'TableDecl');
			assert.deepEqual(
				decl.properties.map((p) => p.kind),
				['KeyProperty', 'ActionsProperty', 'GenericProperty', 'GenericProperty', 'EntriesProperty']
			);
		});

		it('records key expressions with their match kinds', () => {
			const control = firstDecl(table, 'ControlDecl');
			const key = expectKind(expectKind(control.locals[0], 'TableDecl').properties[0], 'KeyProperty');
			assert.equal(key.elements[0]!.matchKind.text, 'lpm');
			assert.equal(key.elements[0]!.expr.kind, 'MemberExpr');
		});

		it('records the action list', () => {
			const control = firstDecl(table, 'ControlDecl');
			const actions = expectKind(expectKind(control.locals[0], 'TableDecl').properties[1], 'ActionsProperty');
			assert.deepEqual(
				actions.actions.map((a) => a.name.text),
				['ipv4_forward', 'drop', 'NoAction']
			);
		});

		it('treats `key` and `actions` as ordinary names outside a table', () => {
			const decl = firstDecl('bit<8> key = 1;', 'VarDecl');
			assert.equal(decl.name.text, 'key');
		});
	});

	describe('expressions', () => {
		it('gives a for-loop update assignment a span covering its value', () => {
			const src = 'action a() { bit<8> i; for (i = 0; i < 4; i = i + 1) { } }';
			const action = firstDecl(src, 'ActionDecl');
			const loop = expectKind(action.body?.statements[1], 'ForStmt');
			const update = loop.update[0]!;
			assert.equal(src.slice(update.span.start, update.span.end), 'i = i + 1');
		});

		it('parses a cast of an unambiguous type', () => {
			const decl = firstDecl('const bit<8> x = (bit<8>)1;', 'ConstDecl');
			assert.equal(decl.value!.kind, 'CastExpr');
		});

		it('parses a cast to a named type when followed by a value', () => {
			const decl = firstDecl('const bit<8> x = (ip4Addr_t)y;', 'ConstDecl');
			assert.equal(decl.value!.kind, 'CastExpr');
		});

		it('reads `(a) - b` as arithmetic, recording the discarded cast reading', () => {
			const decl = firstDecl('const bit<8> x = (a) - b;', 'ConstDecl');
			const left = expectKind(expectKind(decl.value, 'BinaryExpr').left, 'ParenExpr');
			// The discarded cast reading is kept so name resolution can flag the
			// case where `a` really does name a type.
			assert.equal(left.castCandidate?.text, 'a');
		});

		it('parses slices, indexes and generic calls', () => {
			const control = firstDecl(
				`control C() { apply {
					a = b[3:0];
					c = d[2];
					e = packet.lookahead<bit<16>>();
				} }`,
				'ControlDecl'
			);
			const values = (control.body?.statements ?? []).map((stmt) => expectKind(stmt, 'AssignStmt').value);
			assert.equal(values[0]?.kind, 'SliceExpr');
			assert.equal(values[1]?.kind, 'IndexExpr');
			assert.equal(expectKind(values[2], 'CallExpr').typeArgs.length, 1);
		});

		it('respects operator precedence', () => {
			const decl = firstDecl('const bit<8> x = 1 + 2 * 3;', 'ConstDecl');
			const root = expectKind(decl.value, 'BinaryExpr');
			assert.equal(root.operator, '+');
			assert.equal(expectKind(root.right, 'BinaryExpr').operator, '*');
		});

		it('parses list and structure literals', () => {
			assert.equal(firstDecl('const t x = { 1, 2, 3 };', 'ConstDecl').value!.kind, 'ListExpr');
			assert.equal(firstDecl('const t x = { a = 1, b = 2 };', 'ConstDecl').value!.kind, 'StructExpr');
			assert.equal(firstDecl('const t x = {#};', 'ConstDecl').value!.kind, 'InvalidHeaderExpr');
		});
	});

	describe('error recovery', () => {
		it('keeps parsing declarations after a broken one', () => {
			const { program, errors } = parseSource('header @ bad;\nheader good_t { bit<8> f; }');
			assert.ok(errors.length > 0, 'the broken declaration should be reported');
			const good = program.declarations.find(
				(d): d is ast.StructLikeDecl => d.kind === 'StructLikeDecl' && d.name.text === 'good_t'
			);
			assert.ok(good, 'the declaration after the error should still be parsed');
			assert.deepEqual(
				good.fields.map((f) => f.name.text),
				['f']
			);
		});

		it('survives a missing closing brace without losing the rest of the file', () => {
			const { program } = parseSource('control C() { apply { \nheader later_t { bit<8> f; }');
			assert.ok(program.declarations.length >= 1);
		});

		it('still yields a state with a transition when the target is missing', () => {
			// This is the state of the file the instant the user types `transition `,
			// which is exactly when completion is requested.
			const { program } = parseSource('parser P() { state start { transition } }');
			const parser = program.declarations.find((d): d is ast.ParserDecl => d.kind === 'ParserDecl')!;
			const transition = parser.states[0]!.transition!;
			assert.ok(transition, 'the transition node must survive');
			assert.equal(transition.target!.missing, true);
			assert.equal(transition.target!.text, '');
		});

		it('places a missing name at the cursor so completion can anchor to it', () => {
			const src = 'parser P() { state start { transition } }';
			const { program } = parseSource(src);
			const parser = expectKind(program.declarations[0], 'ParserDecl');
			const name = parser.states[0]!.transition!.target!;
			assert.equal(name.span.start, name.span.end, 'a missing name is zero-width');
			assert.equal(src.slice(name.span.start, name.span.start + 1), '}');
		});

		it('reports at most one error per position', () => {
			const { errors } = parseSource('header h { bit<8> ; }');
			const positions = new Set(errors.map((e) => e.span.start));
			assert.equal(positions.size, errors.length);
		});

		it('reports a missing semicolon at the end of the statement, not on the next line', () => {
			const src = 'control C() { apply {\n\thdr.ttl = hdr.ttl - 1\n\thdr.x = 1;\n} }';
			const { program, errors } = parseSource(src);
			assert.deepEqual(
				errors.map((e) => e.message),
				['Expected `;` to end the statement.']
			);
			const at = errors[0]!.span.start;
			assert.equal(src.slice(at - 1, at + 1), '1\n', 'anchored right after the statement');
			const body = expectKind(program.declarations[0], 'ControlDecl').body!;
			assert.deepEqual(
				body.statements.map((s) => s.kind),
				['AssignStmt', 'AssignStmt']
			);
		});

		it('reports a missing semicolon after every kind of statement', () => {
			const cases: [string, number][] = [
				['control C() { apply { f() } }', 1],
				['control C() { apply { return } }', 1],
				['control C() { apply { exit } }', 1],
				['control C() { apply { bit<8> x = 1 } }', 1],
				['control C() { apply { const bit<8> x = 1 } }', 1],
				['parser P() { state start { transition accept } }', 1],
				['const bit<8> X = 1', 1],
				['header h { bit<8> f }', 1],
				['typedef bit<8> t', 1],
				// Block statements and `transition select` take no semicolon.
				['control C() { apply { { } if (true) { } switch (x) { } } }', 0],
				['parser P() { state start { transition select(x) { default: accept; } } }', 0]
			];
			for (const [src, count] of cases) {
				const { errors } = parseSource(src);
				assert.equal(
					errors.length,
					count,
					`${JSON.stringify(src)}: ${errors.map((e) => e.message).join('; ')}`
				);
			}
		});

		it('does not pile a semicolon error on top of a broken statement', () => {
			const { errors } = parseSource('control C() { apply { x = } }');
			assert.equal(errors.length, 1, errors.map((e) => e.message).join('; '));
		});

		it('rejects statements after the transition of a parser state', () => {
			const { program, errors } = parseSource('parser P() { state start { transition accept; x = 1; } }');
			assert.deepEqual(
				errors.map((e) => e.message),
				['The `transition` statement must be the last statement in a parser state.']
			);
			const state = expectKind(program.declarations[0], 'ParserDecl').states[0]!;
			assert.equal(state.transition!.target!.text, 'accept');
			assert.equal(state.statements.length, 1, 'the trailing statement is still parsed');
		});

		it('rejects a `;` after a transition, which p4c does not accept', () => {
			const select = 'parser P() { state start { transition select(x) { default: accept; }; } }';
			const { program, errors } = parseSource(select);
			assert.deepEqual(
				errors.map((e) => e.message),
				['A `transition select` block takes no `;` after its closing `}`.']
			);
			const at = errors[0]!.span;
			assert.equal(select.slice(at.start, at.end), ';', 'anchored on the stray `;`');
			const state = expectKind(program.declarations[0], 'ParserDecl').states[0]!;
			assert.ok(state.transition!.select, 'the transition still parses');

			const plain = parseSource('parser P() { state start { transition accept;; } }');
			assert.deepEqual(
				plain.errors.map((e) => e.message),
				['A parser state takes no `;` after its `transition` statement.']
			);
		});

		it('rejects a transition outside a parser state', () => {
			const { program, errors } = parseSource('control C() { apply { transition accept; x = 1; } }');
			assert.deepEqual(
				errors.map((e) => e.message),
				['A `transition` statement is only allowed in a parser state.']
			);
			const body = expectKind(program.declarations[0], 'ControlDecl').body!;
			assert.equal(body.statements.at(-1)!.kind, 'AssignStmt', 'parsing resumes after it');
		});

		it('terminates on pathological input', () => {
			for (const src of ['{{{{{{', '<<<<<<', 'parser', 'control C() {', 'table t {']) {
				const { program } = parseSource(src);
				assert.ok(program, `should still return a program for ${JSON.stringify(src)}`);
			}
		});
	});
});
