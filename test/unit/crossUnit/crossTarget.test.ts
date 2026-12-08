import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceEdit } from 'vscode-languageserver';
import { computeReferences } from '../../../server/src/features/references.js';
import { computeRename } from '../../../server/src/features/rename.js';
import { fixtureUri, positionOf, sessionFor } from '../../helpers/session.js';

const CHECK = fixtureUri('two-targets/shared/check.p4');

function rename(uri: string, needle: string, newName: string, into = 0) {
	const session = sessionFor('two-targets');
	const at = session.locate(uri, positionOf(session, uri, needle, into))!;
	return computeRename(session.allUnits(), at, newName);
}

function editedFiles(edit: WorkspaceEdit): string[] {
	const uris = edit.changes
		? Object.keys(edit.changes)
		: (edit.documentChanges ?? []).map((c) => ('textDocument' in c ? c.textDocument.uri : ''));
	return uris.map((u) => u.split('/two-targets/')[1]!).sort();
}

describe('references and rename across targets', () => {
	it('edits files under both targets when renaming in a shared file', () => {
		const result = rename(CHECK, 'verdicts_t verdicts', 'checks_t');
		assert.ok(result && !('reason' in result));
		assert.deepEqual(editedFiles(result), ['shared/check.p4', 'shared/top.p4', 'targets/bmv2/pipeline.p4', 'targets/tofino/pipeline.p4']);
	});

	it('edits both targets declarations when renaming SIZE from its use', () => {
		const result = rename(CHECK, 'SIZE;', 'LOOKUP_SIZE');
		assert.ok(result && !('reason' in result));
		assert.deepEqual(editedFiles(result), ['shared/check.p4', 'targets/bmv2/resources.p4', 'targets/tofino/resources.p4']);
	});

	it('finds references from a shared file under every target', () => {
		const session = sessionFor('two-targets');
		const at = session.locate(CHECK, positionOf(session, CHECK, 'SIZE;'))!;
		const files = computeReferences(session.allUnits(), at, true).map((l) => l.uri.split('/two-targets/')[1]);
		assert.deepEqual([...new Set(files)].sort(), ['shared/check.p4', 'targets/bmv2/resources.p4', 'targets/tofino/resources.p4']);
	});

	it('asks for confirmation when a rename changes a control-plane name', () => {
		const result = rename(CHECK, 'table lookup', 'arp_lookup', 6);
		assert.ok(result && !('reason' in result));
		const annotation = result.changeAnnotations?.['controlPlane'];
		assert.equal(annotation?.needsConfirmation, true);
		assert.match(annotation?.label ?? '', /Check\.lookup → Check\.arp_lookup/);
	});

	it('refuses to rename a name declared in a pack file', () => {
		const pipeline = fixtureUri('two-targets/targets/bmv2/pipeline.p4');
		const result = rename(pipeline, 'standard_metadata_t sm', 'sm_t');
		assert.ok(result && 'reason' in result);
	});
});
