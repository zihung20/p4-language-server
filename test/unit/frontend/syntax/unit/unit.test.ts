import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';
import type { Session } from '../../../../../server/src/lsp/session/session.js';
import { computeDefinition } from '../../../../../server/src/features/definition.js';
import { analyzeSource } from '../../../../helpers/analyze.js';
import { cursorAt, fixtureUri, sessionFor, exampleUri, exampleSessionFor } from '../../../../helpers/session.js';
import { diagnosticsOf, errorMessages, messageOf } from '../../../../helpers/diagnostics.js';
import { positionOf } from '../../../../helpers/position.js';

const CHECK = exampleUri('two-targets/shared/check.p4');

function definitionOf(session: Session, uri: string, needle: string) {
	return computeDefinition(cursorAt(session, uri, needle))[0];
}

const errors = (session: Session, uri: string): string[] => errorMessages(session.diagnosticsFor(uri));

const virtualUri = (name: string) => pathToFileURL(path.resolve('/virtual', name)).toString();

describe('units', () => {
	it('resolves names in an included-only file from its includer', () => {
		const session = exampleSessionFor('two-targets');
		assert.deepEqual(errors(session, CHECK), []);
		assert.equal(definitionOf(session, CHECK, 'NoAction')?.uri.endsWith('core.p4'), true);
		assert.equal(definitionOf(session, CHECK, 'headers hdr')?.uri, exampleUri('two-targets/shared/top.p4'));
	});

	it('leaves a name declared after the include line unresolved', () => {
		const analysis = analyzeSource('#include "use.p4"\nconst bit<8> LATE = 1;\n', {
			uri: virtualUri('main.p4'),
			files: { [virtualUri('use.p4')]: 'const bit<8> X = LATE;\n' }
		});
		const messages = diagnosticsOf(analysis, virtualUri('use.p4')).map((d) => messageOf(d));
		assert.match(messages.join('\n'), /used before it is declared/);
	});

	it('moves the definition of SIZE when the target switches', () => {
		const session = exampleSessionFor('two-targets');
		assert.equal(definitionOf(session, CHECK, 'SIZE;')?.uri, exampleUri('two-targets/targets/bmv2/resources.p4'));
		session.projects.selectTarget('tofino');
		assert.equal(definitionOf(session, CHECK, 'SIZE;')?.uri, exampleUri('two-targets/targets/tofino/resources.p4'));
	});

	it('reads a file only one target reaches through that target', () => {
		const session = exampleSessionFor('two-targets');
		const context = session.projects.contextOf(exampleUri('two-targets/targets/tofino/pipeline.p4'));
		assert.equal(context.kind === 'target' && context.target.name, 'tofino');
		assert.equal(context.kind === 'target' && context.notInActiveTarget, true);
		assert.deepEqual(errors(session, exampleUri('two-targets/targets/tofino/pipeline.p4')), []);
	});

	it('reads both pipelines with no errors', () => {
		const session = exampleSessionFor('two-targets');
		assert.deepEqual(errors(session, exampleUri('two-targets/targets/bmv2/pipeline.p4')), []);
	});

	it('gives one entry with two define sets different declarations', () => {
		const session = sessionFor('profiles');
		const main = fixtureUri('profiles/main.p4');
		const declares = (name: string) =>
			session
				.analysisFor(main)
				.names.allSymbols.some(
					(s) => s.name === 'TABLE_SIZE' && s.nameSpan.start === session.files.getText(main)!.indexOf(name)
				);
		assert.equal(declares('TABLE_SIZE = 1024'), true);
		session.projects.selectTarget('small');
		assert.equal(declares('TABLE_SIZE = 16'), true);
	});

	it('expands function-like macros, #if expressions and #include MACRO', () => {
		const session = sessionFor('macros');
		const main = fixtureUri('macros/main.p4');
		const names = session.analysisFor(main).names.allSymbols.map((s) => s.name);
		assert.ok(names.includes('WIDE') && !names.includes('NARROW'));
		assert.ok(names.includes('FROM_FIELDS'));
		assert.ok(names.includes('a') && names.includes('b'));
		assert.ok(!names.includes('T2_ONLY'), 'a file behind #ifdef stays out until the macro is defined');
	});

	it('reports an error inside a macro expansion at the macro use', () => {
		const analysis = analyzeSource('#define BAD(x) const bit<8> x = MISSING;\nBAD(y)\n');
		const diagnostic = diagnosticsOf(analysis).find((d) => /MISSING/.test(messageOf(d)));
		assert.equal(diagnostic?.range.start.line, 1);
	});

	it('reports an include cycle once and stops', () => {
		const session = sessionFor('cycle');
		const analysis = session.analysisFor(fixtureUri('cycle/a.p4'));
		const all = ['a.p4', 'b.p4'].flatMap((f) => diagnosticsOf(analysis, fixtureUri('cycle', f)));
		const inB = all.filter((d) => /cycle/i.test(messageOf(d)));
		assert.equal(inB.length, 1);
		assert.equal(inB[0]?.range.start.line, 0);
	});

	it('maps positions back to the right file and line', () => {
		const session = exampleSessionFor('two-targets');
		const analysis = session.analysisFor(CHECK);
		const position = positionOf(session.files.getText(CHECK)!, 'table lookup', 6);
		const offset = analysis.map.toOffset(CHECK, position)!;
		assert.deepEqual(analysis.map.toPosition(offset), { uri: CHECK, position });
	});
});
