import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Diagnostic, Location, WorkspaceEdit } from 'vscode-languageserver-protocol';
import type { TargetsResult } from '../../shared/protocol.js';
import { startServer, type TestServer } from '../helpers/lspClient.js';

const WORKSPACE = path.resolve('examples/two-targets');
const SHARED = 'shared/check.p4';
const relative = (uri: string): string => path.relative(WORKSPACE, fileURLToPath(uri));

// A shared file means something different under each target; check it over stdio, as VS Code sees it.
describe('two targets over stdio', () => {
	let server: TestServer;

	before(async () => {
		server = await startServer(WORKSPACE, { rules: {} });
	});
	after(() => server.stop());

	async function diagnosticsOf(file: string): Promise<Diagnostic[]> {
		server.diagnostics.delete(server.uriOf(file));
		server.open(file);
		return server.waitForDiagnostics(file);
	}

	async function definition(file: string, needle: string): Promise<string> {
		const result = await server.request<Location | Location[] | null>(
			'textDocument/definition',
			server.at(file, needle, 1)
		);
		const first = Array.isArray(result) ? result[0] : result;
		return first ? relative(first.uri) : 'none';
	}

	it('finds both targets', async () => {
		const result = await server.request<TargetsResult>('p4/targets');
		assert.deepEqual(result.targets.map((t) => t.name).sort(), ['bmv2', 'tofino']);
	});

	it('shows no errors in any file', async () => {
		for (const file of [
			'shared/check.p4',
			'shared/top.p4',
			'targets/bmv2/pipeline.p4',
			'targets/tofino/pipeline.p4'
		]) {
			assert.deepEqual(
				(await diagnosticsOf(file)).filter((d) => d.severity === 1),
				[],
				file
			);
		}
	});

	it('goes to the bundled v1model.p4', async () => {
		assert.match(await definition('targets/bmv2/pipeline.p4', 'mark_to_drop'), /v1model\.p4$/);
	});

	it('resolves a shared name to the selected target', async () => {
		assert.equal(await definition(SHARED, 'SIZE;'), 'targets/bmv2/resources.p4');
		await server.request('p4/selectTarget', { name: 'tofino' });
		assert.equal(await definition(SHARED, 'SIZE;'), 'targets/tofino/resources.p4');
		const width = (await diagnosticsOf(SHARED)).filter((d) => d.code === 'tna/condition-width');
		assert.deepEqual(
			width.map((d) => d.range.start.line),
			[server.at(SHARED, 'hdr.arp.protoType ==').position.line]
		);
		await server.request('p4/selectTarget', { name: 'bmv2' });
	});

	it('renames a shared name under both targets', async () => {
		const edit = await server.request<WorkspaceEdit | null>('textDocument/rename', {
			...server.at(SHARED, 'SIZE;', 1),
			newName: 'LOOKUP_SIZE'
		});
		assert.deepEqual(
			Object.keys(edit?.changes ?? {})
				.map(relative)
				.sort(),
			[SHARED, 'targets/bmv2/resources.p4', 'targets/tofino/resources.p4']
		);
	});
});
