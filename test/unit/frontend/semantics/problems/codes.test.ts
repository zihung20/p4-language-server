import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DiagnosticSeverity } from 'vscode-languageserver';
import { analyzeSource } from '../../../../helpers/analyze.js';
import { diagnosticsOf } from '../../../../helpers/diagnostics.js';

const found = (source: string) => diagnosticsOf(analyzeSource(source)).map(({ code, severity }) => [code, severity]);

describe('problem codes', () => {
	it('give a problem its default severity', () => {
		assert.deepEqual(found('#error stop'), [['preprocessor', DiagnosticSeverity.Error]]);
		assert.deepEqual(found('#warning careful'), [['preprocessor-warning', DiagnosticSeverity.Warning]]);
		assert.deepEqual(found('parser P() { state start { transition accept; } state lost { transition accept; } }'), [
			['unreachable-state', DiagnosticSeverity.Warning]
		]);
	});
});
