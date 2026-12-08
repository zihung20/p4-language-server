// Opens every file of the repository in a downloaded VS Code and fails on any problem the editor shows:
// schema checks on JSON, TypeScript, CSS, and our own server on P4. `npm run check`
// covers our lint rules; this covers what a contributor sees when they open a file.
//   npm run build && node tools/checks/editor.ts
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';
import { freshProfile } from '../vscode/profile.ts';

const ROOT = process.cwd();
const SCRATCH = path.join(ROOT, '.vscode-test/check-editor');
const REPORT = path.join(SCRATCH, 'problems.json');
/** P4 programs written to contain errors, for the tests that check them. */
const EXPECTED_ERRORS = /^test\/(fixtures|conformance)\//;
const BINARY = /\.(png|svg|mp4)$/;
const SETTINGS = {
	// The schemas named by `$schema` in knip.json and the grammar; a fresh profile refuses to download them.
	'json.schemaDownload.trustedDomains': { 'https://unpkg.com/': true, 'https://raw.githubusercontent.com/': true }
};

// Runs inside VS Code: opens each file, waits for the checkers, writes every diagnostic.
const RUNNER = `
const vscode = require('vscode');
const fs = require('node:fs');
exports.run = async () => {
	const { files, report } = JSON.parse(process.env.CHECK_EDITOR);
	// Checkers that pull diagnostics compute them only for files open in a tab.
	for (const file of files) {
		await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file), { preview: false, preserveFocus: true });
	}
	let last = -1;
	for (let i = 0; i < 60; i++) {
		await new Promise((r) => setTimeout(r, 2000));
		const count = vscode.languages.getDiagnostics().reduce((n, [, d]) => n + d.length, 0);
		if (i >= 5 && count === last) break;
		last = count;
	}
	const names = ['error', 'warning', 'info', 'hint'];
	const problems = vscode.languages.getDiagnostics().flatMap(([uri, list]) =>
		list.filter((d) => d.severity <= 1).map((d) => ({
			file: vscode.workspace.asRelativePath(uri), line: d.range.start.line + 1,
			severity: names[d.severity], source: d.source ?? '', message: d.message
		})));
	fs.writeFileSync(report, JSON.stringify(problems));
};
`;

async function main(): Promise<void> {
	const files = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
		.trim()
		.split('\n')
		.filter((file) => !EXPECTED_ERRORS.test(file) && !BINARY.test(file) && existsSync(path.join(ROOT, file)));
	const profile = freshProfile(SCRATCH, SETTINGS);
	writeFileSync(path.join(SCRATCH, 'runner.cjs'), RUNNER);
	await runTests({
		extensionDevelopmentPath: ROOT,
		extensionTestsPath: path.join(SCRATCH, 'runner.cjs'),
		launchArgs: [ROOT, ...profile],
		extensionTestsEnv: {
			CHECK_EDITOR: JSON.stringify({ files: files.map((file) => path.join(ROOT, file)), report: REPORT })
		}
	});
	const problems: Array<Record<string, string | number>> = JSON.parse(readFileSync(REPORT, 'utf8'));
	for (const p of problems) {
		console.error(`${p.file}:${p.line} ${p.severity} [${p.source}] ${p.message}`);
	}
	console.log(`${files.length} files, ${problems.length} problems.`);
	process.exitCode = problems.length > 0 ? 1 : 0;
}

await main();
