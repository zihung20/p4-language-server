import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';
import { computeDefinition } from '../../../server/src/features/definition.js';
import { Analyzer } from '../../../server/src/analysis/analyzer.js';
import { FileStore } from '../../../server/src/files/index.js';
import { BUNDLED } from '../../helpers/packs.js';
import { diagnosticsFor, fixtureUri, positionOf, sessionFor } from '../../helpers/session.js';
import { diagnosticsOf, messageOf } from '../../helpers/diagnostics.js';

const CHECK = fixtureUri('two-targets/shared/check.p4');

function definitionOf(session: ReturnType<typeof sessionFor>, uri: string, needle: string, into = 0) {
	const at = session.locate(uri, positionOf(session, uri, needle, into))!;
	return computeDefinition(at)[0];
}

function errors(session: ReturnType<typeof sessionFor>, uri: string): string[] {
	return diagnosticsFor(session, uri)
		.filter((d) => d.severity === 1)
		.map((d) => messageOf(d));
}

/** Virtual files under one folder, analysed as a unit from `entry`. */
function virtualUnit(files: Record<string, string>, entry: string) {
	const store = new FileStore({ userPaths: [], bundledPath: BUNDLED });
	const uri = (name: string) => pathToFileURL(path.resolve('/virtual', name)).toString();
	for (const [name, text] of Object.entries(files)) {
		store.setOverlay(uri(name), text);
	}
	return { analysis: new Analyzer(store).analyzeSpec({ entryUri: uri(entry), defines: {} }), uri };
}

describe('units', () => {
	it('resolves names in an included-only file from its includer', () => {
		const session = sessionFor('two-targets');
		assert.deepEqual(errors(session, CHECK), []);
		assert.equal(definitionOf(session, CHECK, 'NoAction')?.uri.endsWith('core.p4'), true);
		assert.equal(definitionOf(session, CHECK, 'headers hdr')?.uri, fixtureUri('two-targets/shared/top.p4'));
	});

	it('leaves a name declared after the include line unresolved', () => {
		const { analysis, uri } = virtualUnit(
			{ 'main.p4': '#include "use.p4"\nconst bit<8> LATE = 1;\n', 'use.p4': 'const bit<8> X = LATE;\n' },
			'main.p4'
		);
		const messages = diagnosticsOf(analysis, uri('use.p4')).map((d) => messageOf(d));
		assert.match(messages.join('\n'), /used before it is declared/);
	});

	it('moves the definition of SIZE when the target switches', () => {
		const session = sessionFor('two-targets');
		assert.equal(definitionOf(session, CHECK, 'SIZE;')?.uri, fixtureUri('two-targets/targets/bmv2/resources.p4'));
		session.selectTarget('tofino');
		assert.equal(definitionOf(session, CHECK, 'SIZE;')?.uri, fixtureUri('two-targets/targets/tofino/resources.p4'));
	});

	it('reads a file only one target reaches through that target', () => {
		const session = sessionFor('two-targets');
		const context = session.contextOf(fixtureUri('two-targets/targets/tofino/pipeline.p4'));
		assert.equal(context.kind === 'target' && context.target.name, 'tofino');
		assert.equal(context.kind === 'target' && context.notInActiveTarget, true);
		assert.deepEqual(errors(session, fixtureUri('two-targets/targets/tofino/pipeline.p4')), []);
	});

	it('reads both pipelines with no errors', () => {
		const session = sessionFor('two-targets');
		assert.deepEqual(errors(session, fixtureUri('two-targets/targets/bmv2/pipeline.p4')), []);
	});

	it('gives one entry with two define sets different declarations', () => {
		const session = sessionFor('profiles');
		const main = fixtureUri('profiles/main.p4');
		const inactive = (name: string) =>
			session
				.analysisFor(main)
				.bound.allSymbols.some((s) => s.name === 'TABLE_SIZE' && s.nameSpan.start === session.files.getText(main)!.indexOf(name));
		assert.equal(inactive('TABLE_SIZE = 1024'), true);
		session.selectTarget('small');
		assert.equal(inactive('TABLE_SIZE = 16'), true);
	});

	it('expands function-like macros, #if expressions and #include MACRO', () => {
		const session = sessionFor('macros');
		const main = fixtureUri('macros/main.p4');
		const names = session.analysisFor(main).bound.allSymbols.map((s) => s.name);
		assert.ok(names.includes('WIDE') && !names.includes('NARROW'));
		assert.ok(names.includes('FROM_FIELDS'));
		assert.ok(names.includes('a') && names.includes('b'));
		assert.ok(!names.includes('T2_ONLY'), 'a file behind #ifdef stays out until the macro is defined');
	});

	it('reports an error inside a macro expansion at the macro use', () => {
		const { analysis, uri } = virtualUnit({ 'main.p4': '#define BAD(x) const bit<8> x = MISSING;\nBAD(y)\n' }, 'main.p4');
		const diagnostic = diagnosticsOf(analysis, uri('main.p4')).find((d) => /MISSING/.test(messageOf(d)));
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
		const session = sessionFor('two-targets');
		const analysis = session.analysisFor(CHECK);
		const position = positionOf(session, CHECK, 'table lookup', 6);
		const offset = analysis.map.toOffset(CHECK, position)!;
		assert.deepEqual(analysis.map.toPosition(offset), { uri: CHECK, position });
	});
});
