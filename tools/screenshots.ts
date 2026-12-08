// Opens the example in a separate, downloaded VS Code with this extension loaded, checks the
// extension activates, and saves screenshots of each feature to docs/public/screenshots/.
//   npm run build && node tools/screenshots.ts
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'docs/public/screenshots');
const SCRATCH = path.join(ROOT, '.vscode-test/screenshots');
const WORKSPACE = path.join(SCRATCH, 'workspace');
const FILE = path.join(WORKSPACE, 'example1.p4');
const WINDOW = { width: 1100, height: 720 };
const ACTIVATION_TIMEOUT_MS = 60_000;
/** Long enough for the server to answer and VS Code to draw the result. */
const SETTLE_MS = 1500;

const SETTINGS = {
	'workbench.colorTheme': 'Default Dark Modern',
	'workbench.startupEditor': 'none',
	'workbench.tips.enabled': false,
	'workbench.enableExperiments': false,
	'security.workspace.trust.enabled': false,
	'telemetry.telemetryLevel': 'off',
	'update.mode': 'none',
	'extensions.autoCheckUpdates': false,
	'chat.disableAIFeatures': true,
	'editor.minimap.enabled': false,
	'editor.fontSize': 14,
	'window.zoomLevel': 0,
	'window.commandCenter': false,
	'workbench.layoutControl.enabled': false,
	'breadcrumbs.enabled': false,
	'workbench.secondarySideBar.defaultVisibility': 'hidden'
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
	prepareWorkspace();
	const app = await launch(await downloadAndUnzipVSCode('stable'));
	try {
		const page = await app.firstWindow();
		await waitForActivation(page);
		mkdirSync(OUT, { recursive: true });
		await captureAll(page);
		console.log(`Extension activated; screenshots saved to ${path.relative(ROOT, OUT)}/.`);
	} finally {
		await app.close();
	}
}

/** A fresh copy of the example, so typing into it never touches the fixture. */
function prepareWorkspace(): void {
	rmSync(SCRATCH, { recursive: true, force: true });
	cpSync(path.join(ROOT, 'test/fixtures/example'), WORKSPACE, { recursive: true });
	mkdirSync(path.join(SCRATCH, 'user/User'), { recursive: true });
	writeFileSync(path.join(SCRATCH, 'user/User/settings.json'), JSON.stringify(SETTINGS, null, '\t'));
}

async function launch(executablePath: string): Promise<ElectronApplication> {
	const app = await electron.launch({
		executablePath,
		args: [
			`--extensionDevelopmentPath=${ROOT}`,
			`--user-data-dir=${path.join(SCRATCH, 'user')}`,
			`--extensions-dir=${path.join(SCRATCH, 'extensions')}`,
			'--disable-extensions',
			'--skip-welcome',
			'--skip-release-notes',
			'--disable-workspace-trust',
			WORKSPACE,
			FILE
		]
	});
	await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height), WINDOW);
	return app;
}

/** The status bar item only appears once the client started and the server answered. */
async function waitForActivation(page: Page): Promise<void> {
	await page.locator('.statusbar-item', { hasText: /^P4: / }).first().waitFor({ timeout: ACTIVATION_TIMEOUT_MS });
	await sleep(SETTLE_MS);
}

async function captureAll(page: Page): Promise<void> {
	await goTo(page, 'header ipv4_t');
	await shot(page, 'highlighting', '.part.editor');

	await goTo(page, 'ipv4_lpm.apply', 2);
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await shot(page, 'hover-table', '.part.editor');

	await goTo(page, 'hdr.ipv4.ttl = hdr.ipv4.ttl', 9);
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await shot(page, 'hover-field', '.part.editor');

	// `transition accept;` becomes `transition ▸;`.
	await goTo(page, 'transition accept;\n    }\n\n    // User-defined', 11);
	await replaceWord(page, '');
	await page.keyboard.press('Control+Space');
	await shot(page, 'completion-transition', '.part.editor');
	await revert(page);

	// `hdr.ipv4.ttl - 1` becomes `hdr.ipv4.▸ - 1`.
	await goTo(page, 'hdr.ipv4.ttl - 1', 9);
	await replaceWord(page, '');
	await page.keyboard.press('Control+Space');
	await shot(page, 'completion-members', '.part.editor');
	await revert(page);

	// Pointing the arm at `accept` leaves the `parse_ipv4` state unreachable.
	await goTo(page, 'TYPE_IPV4: parse_ipv4;', 11);
	await replaceWord(page, 'accept');
	await runCommand(page, 'View: Focus Problems');
	await shot(page, 'diagnostics', '.monaco-workbench');
	await runCommand(page, 'View: Focus Active Editor Group');
	await revert(page);

	await shot(page, 'status-bar', '.part.statusbar');
	await runCommand(page, 'P4: Select Target');
	await shot(page, 'select-target', '.monaco-workbench');
	await page.keyboard.press('Escape');
}

/** Puts the cursor `into` characters into the first `needle` in the file. */
async function goTo(page: Page, needle: string, into = 0): Promise<void> {
	const text = readFileSync(FILE, 'utf8');
	const index = text.indexOf(needle);
	if (index < 0) {
		throw new Error(`${needle} is not in ${FILE}`);
	}
	const before = text.slice(0, index + into);
	const line = before.split('\n').length;
	const column = before.length - before.lastIndexOf('\n');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+G');
	await page.keyboard.type(`${line}:${column}`);
	await page.keyboard.press('Enter');
	await sleep(300);
}

async function runKeys(page: Page, keys: readonly string[]): Promise<void> {
	for (const key of keys) {
		await page.keyboard.press(key);
	}
}

async function runCommand(page: Page, title: string): Promise<void> {
	await page.keyboard.press('ControlOrMeta+Shift+P');
	await page.keyboard.type(title);
	await sleep(300);
	await page.keyboard.press('Enter');
}

/** Replaces the word under the cursor (selected with Cmd/Ctrl+D) with `text`. */
async function replaceWord(page: Page, text: string): Promise<void> {
	await page.keyboard.press('ControlOrMeta+D');
	await page.keyboard.press('Backspace');
	if (text) {
		await page.keyboard.type(text);
	}
	await page.keyboard.press('Escape');
}

/** Back to the file on disk, so each scene starts from the same text. */
async function revert(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await runCommand(page, 'File: Revert File');
	await sleep(SETTLE_MS);
}

async function shot(page: Page, name: string, selector: string): Promise<void> {
	await sleep(SETTLE_MS);
	await page
		.locator(selector)
		.first()
		.screenshot({ path: path.join(OUT, `${name}.png`) });
	console.log(`  ${name}.png`);
}

await main();
