import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	CompilerRunner,
	parseCompilerOutput,
	pathMapping,
	type CompileRequest
} from '../../../../server/src/features/compiler/index.js';
import { pack } from '../../../helpers/packs.js';

const FAKE = path.resolve('test/fixtures/fake-compiler');
const ENTRY = path.join(FAKE, 'main.p4');
const FORMATS = pack('v1model-bmv2').compiler!.errorFormats;

function request(extra: Partial<CompileRequest> = {}, args: string[] = []): CompileRequest {
	return {
		key: 'k',
		entryUri: pathToFileURL(ENTRY).toString(),
		spec: {
			command: [process.execPath, path.join(FAKE, 'compiler.ts'), ...args, '${entry}'],
			errorFormats: FORMATS
		},
		includePaths: [],
		defines: {},
		...extra
	};
}

describe('compiler runner', () => {
	it('parses p4c output onto the right file and line', () => {
		const output = `${ENTRY}(3): [--Werror=type-error] error: bad\n/x/inc.p4(7): warning: w`;
		const byUri = parseCompilerOutput(output, FORMATS, FAKE, pathMapping({}), 'p4c');
		const main = byUri.get(pathToFileURL(ENTRY).toString())!;
		assert.equal(main[0]!.range.start.line, 2);
		assert.equal(main[0]!.message, 'bad');
		assert.ok(byUri.has(pathToFileURL('/x/inc.p4').toString()));
	});

	it('maps errors from a fake compiler to each file', async () => {
		const result = await new CompilerRunner().run(request());
		assert.equal(result.kind, 'done');
		if (result.kind !== 'done') {
			return;
		}
		assert.deepEqual([...result.diagnostics.keys()].map((u) => path.basename(u)).sort(), ['main.p4', 'shared.p4']);
	});

	it('maps paths through a wrapper and path map and back', async () => {
		const mapping = { [FAKE]: '/work' };
		const parsed = parseCompilerOutput('/work/main.p4(3): error: e', FORMATS, FAKE, pathMapping(mapping), 'x');
		assert.ok(parsed.has(pathToFileURL(ENTRY).toString()));
		const wrapper = [process.execPath, path.join(FAKE, 'wrapper.ts')];
		const result = await new CompilerRunner().run(request({ override: { wrapper, pathMap: mapping } }));
		assert.ok(
			result.kind === 'done' && result.diagnostics.has(pathToFileURL(ENTRY).toString()),
			'the container path comes back as the host path'
		);
	});

	it('kills the running compile when a newer one starts', async () => {
		const runner = new CompilerRunner();
		const first = runner.run(request({}, ['--sleep']));
		const second = runner.run(request());
		assert.equal((await first).kind, 'cancelled');
		assert.equal((await second).kind, 'done');
	});

	it('reports a compile killed by its timeout as timed out, not as a clean run', async () => {
		const result = await new CompilerRunner(200).run(request({}, ['--sleep']));
		assert.equal(result.kind, 'timedOut');
	});

	it('runs nothing for an entry that is not a file', async () => {
		const result = await new CompilerRunner().run(request({ entryUri: 'untitled:Untitled-1' }));
		assert.equal(result.kind, 'cancelled');
	});

	it('reports a missing compiler instead of failing', async () => {
		const result = await new CompilerRunner().run(
			request({ spec: { command: ['no-such-p4-compiler', '${entry}'], errorFormats: FORMATS } })
		);
		assert.equal(result.kind, 'missing');
	});
});
