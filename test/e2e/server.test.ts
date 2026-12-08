import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Hover, Location } from 'vscode-languageserver-protocol';
import { TargetsRequest } from '../../shared/protocol.js';
import { startServer, type TestServer } from '../helpers/lspClient.js';

// Drives the bundled server the way VS Code does, over stdio, on the file F5 opens.
describe('language server over stdio', () => {
	let server: TestServer;
	const file = 'example1.p4';

	before(async () => {
		server = await startServer('test/fixtures/example');
		server.open(file);
	});
	after(() => server.stop());

	it('publishes diagnostics with no errors for a valid program', async () => {
		const diagnostics = await server.waitForDiagnostics(file);
		assert.deepEqual(
			diagnostics.filter((d) => d.severity === 1),
			[]
		);
	});

	it('answers hover with the header width', async () => {
		const hover = await server.request<Hover | null>('textDocument/hover', server.at(file, 'ethernet_t'));
		assert.match(JSON.stringify(hover?.contents), /bits/);
	});

	it('jumps from a use to its declaration', async () => {
		const locations = await server.request<Location[]>('textDocument/definition', server.at(file, 'ethernet_t   ethernet', 1));
		assert.ok(locations.length > 0);
	});

	it('answers a targets request that names no file', async () => {
		const result = await server.request<{ targets: unknown[] }>('p4/targets');
		assert.ok(Array.isArray(result.targets));
	});

	it('lists the detected targets', async () => {
		const result = await server.connection.sendRequest(TargetsRequest, {});
		assert.ok(Array.isArray(result.targets));
	});
});
