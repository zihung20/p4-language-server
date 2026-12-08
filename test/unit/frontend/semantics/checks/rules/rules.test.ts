import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	BUILTIN_PACK_RULES,
	CORE_RULES,
	runRules,
	type Rule,
	type RuleSettings
} from '../../../../../../server/src/frontend/semantics/checks/rules/index.js';
import { V1MODEL } from '../../../../../helpers/packs.js';
import { exampleUri, exampleSessionFor } from '../../../../../helpers/session.js';
import { analyzeSource } from '../../../../../helpers/analyze.js';
import { positionOf } from '../../../../../helpers/position.js';
import { messageOf } from '../../../../../helpers/diagnostics.js';

const CHECK = exampleUri('two-targets/shared/check.p4');

const analyse = (source: string) => analyzeSource(source, { pack: V1MODEL });

/** Run options with `settings`, for rules that are not expected to throw. */
const withSettings = (settings: RuleSettings = {}) => ({ settings, onError: () => undefined });

describe('rules', () => {
	it('condition-width stays quiet on a 32-bit if and warns on the nested 48-bit if', () => {
		const session = exampleSessionFor('two-targets');
		session.projects.selectTarget('tofino');
		const warnings = session.diagnosticsFor(CHECK).filter((d) => d.code === 'tna/condition-width');
		assert.equal(warnings.length, 1);
		assert.equal(
			warnings[0]!.range.start.line,
			positionOf(session.files.getText(CHECK)!, 'hdr.arp.protoType ==').line,
			'the inner protoType check'
		);
		assert.match(messageOf(warnings[0]!), /48 bits/);
	});

	it('condition-width does not run under bmv2', () => {
		const session = exampleSessionFor('two-targets');
		assert.equal(session.diagnosticsFor(CHECK).filter((d) => d.code === 'tna/condition-width').length, 0);
	});

	it('a rule that throws leaves the other diagnostics in place', () => {
		const errors: string[] = [];
		const throwing: Rule = {
			id: 'test/throws',
			description: '',
			defaultSeverity: 'error',
			check: () => {
				throw new Error('boom');
			}
		};
		const reporting: Rule = {
			id: 'test/reports',
			description: '',
			defaultSeverity: 'warning',
			check: (p, report) => report(p.bound.program.span, 'still here')
		};
		const findings = runRules(analyse('const bit<8> X = 1;'), [throwing, reporting], {
			settings: {},
			onError: (id) => errors.push(id)
		});
		assert.deepEqual(errors, ['test/throws']);
		assert.deepEqual(
			findings.map((f) => f.message),
			['still here']
		);
	});

	it('a rule set to off in settings does not run', () => {
		const rule: Rule = {
			id: 'test/x',
			description: '',
			defaultSeverity: 'error',
			check: (p, report) => report(p.bound.program.span, 'x')
		};
		assert.equal(runRules(analyse(''), [rule], withSettings({ 'test/x': 'off' })).length, 0);
	});

	it('settings can override a rule parameter and keep the default severity', () => {
		const rule: Rule = {
			id: 'test/p',
			description: '',
			defaultSeverity: 'warning',
			params: { limit: 1, other: 'kept' },
			check: (p, report, params) =>
				report(p.bound.program.span, `${String(params['limit'])} ${String(params['other'])}`)
		};
		const [finding] = runRules(analyse(''), [rule], withSettings({ 'test/p': { limit: 7 } }));
		assert.equal(finding?.message, '7 kept');
		assert.equal(finding?.severity, 'warning');
	});

	it('ingress-metadata-in-egress flags an egress read of a field ingress writes', () => {
		const source = `#include <core.p4>
#include <v1model.p4>
header h_t { bit<8> f; }
struct headers { h_t h; }
struct metadata { bit<8> mark; }
parser P(packet_in p, out headers hdr, inout metadata meta, inout standard_metadata_t sm) { state start { transition accept; } }
control VC(inout headers hdr, inout metadata meta) { apply { } }
control Ig(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) { apply { meta.mark = 1; } }
control Eg(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) { apply { hdr.h.f = meta.mark; } }
control CC(inout headers hdr, inout metadata meta) { apply { } }
control D(packet_out p, in headers hdr) { apply { } }
V1Switch(P(), VC(), Ig(), Eg(), CC(), D()) main;`;
		const rules = BUILTIN_PACK_RULES['v1model-bmv2']!;
		const findings = runRules(
			analyse(source),
			rules,
			withSettings({ 'v1model/ingress-metadata-in-egress': 'warning' })
		);
		assert.deepEqual(
			findings.map((f) => f.code),
			['v1model/ingress-metadata-in-egress']
		);
	});

	it('duplicate-control-plane-name flags two actions with one @name', () => {
		const source = `control C() {
    @name(".same") action a() { }
    @name(".same") action b() { }
    apply { }
}`;
		const findings = runRules(analyse(source), CORE_RULES, withSettings());
		assert.equal(findings.length, 1);
		assert.match(findings[0]!.message, /same/);
	});
});
