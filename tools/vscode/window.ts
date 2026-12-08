// Drives a downloaded VS Code with this extension loaded, by keyboard: for the docs' screenshots and videos.
import { readFileSync } from 'node:fs';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { freshProfile } from './profile.ts';

const ACTIVATION_TIMEOUT_MS = 60_000;
/** Long enough for the server to answer and VS Code to draw the result. */
export const SETTLE_MS = 1500;
/** Long enough for an input box or a list to appear after a key. */
export const KEY_PAUSE_MS = 300;
/** Long enough for a picker to open or an editor tab to close. */
export const PICKER_MS = 500;
/** Long enough for Quick Open to find a file. */
const QUICK_OPEN_MS = 1000;
const CURSOR = '▸';

const SETTINGS = {
	'workbench.colorTheme': 'Default Dark Modern',
	'workbench.startupEditor': 'none',
	'workbench.tips.enabled': false,
	'workbench.enableExperiments': false,
	'editor.minimap.enabled': false,
	// The window opens under the real mouse pointer; hovers in the pictures come from the keyboard.
	'editor.hover.enabled': 'off',
	'editor.fontSize': 14,
	'window.zoomLevel': 0,
	'window.commandCenter': false,
	// A native macOS context menu is outside the page, so it would not be in the picture.
	'window.menuStyle': 'custom',
	'workbench.layoutControl.enabled': false,
	'breadcrumbs.enabled': false,
	'editor.stickyScroll.enabled': false,
	'workbench.secondarySideBar.defaultVisibility': 'hidden'
};

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface WindowSize {
	readonly width: number;
	readonly height: number;
}

export interface VSCodeWindow {
	readonly app: ElectronApplication;
	readonly page: Page;
}

/** Opens `file` of `workspace` in a downloaded VS Code with this extension, and waits until the server answers. */
export async function openVSCode(
	scratch: string,
	workspace: string,
	file: string,
	size: WindowSize
): Promise<VSCodeWindow> {
	const executablePath = await downloadAndUnzipVSCode('stable');
	const app = await electron.launch({
		executablePath,
		args: [
			`--extensionDevelopmentPath=${process.cwd()}`,
			...freshProfile(scratch, SETTINGS),
			'--skip-welcome',
			'--skip-release-notes',
			workspace,
			file
		]
	});
	try {
		const page = await app.firstWindow();
		await waitForActivation(page);
		await app.evaluate(
			({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0]?.setSize(width, height),
			size
		);
		await sleep(SETTLE_MS);
		return { app, page };
	} catch (error) {
		await app.close();
		throw error;
	}
}

/** The status bar item only appears once the client started and the server answered. */
async function waitForActivation(page: Page): Promise<void> {
	await page.locator('.statusbar-item', { hasText: /^P4: / }).first().waitFor({ timeout: ACTIVATION_TIMEOUT_MS });
	await sleep(SETTLE_MS);
}

/** Picks `name` in the open Select Target list. */
export async function pickTarget(page: Page, name: string): Promise<void> {
	await sleep(PICKER_MS);
	await page.keyboard.type(name);
	await sleep(KEY_PAUSE_MS);
	await page.keyboard.press('Enter');
	await sleep(SETTLE_MS);
}

/** Opens a workspace file by its relative path through Quick Open. */
export async function openFile(page: Page, relative: string): Promise<void> {
	await page.keyboard.press('Escape');
	await page.keyboard.press('ControlOrMeta+P');
	await page.keyboard.type(relative);
	await sleep(QUICK_OPEN_MS);
	await page.keyboard.press('Enter');
	await sleep(SETTLE_MS);
}

/**
 * Puts the cursor at the `▸` in the first match of `needle` in `file`, or at
 * the match's start without one. `file` must be the open editor.
 */
export async function goTo(page: Page, needle: string, file: string): Promise<void> {
	const text = readFileSync(file, 'utf8');
	const plain = needle.replace(CURSOR, '');
	const index = text.indexOf(plain);
	if (index < 0) {
		throw new Error(`${plain} is not in ${file}`);
	}
	const { line, character } = TextDocument.create('', 'p4', 0, text).positionAt(
		index + Math.max(needle.indexOf(CURSOR), 0)
	);
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+G');
	await page.keyboard.type(`${line + 1}:${character + 1}`);
	await page.keyboard.press('Enter');
	await sleep(KEY_PAUSE_MS);
}

export async function runKeys(page: Page, keys: readonly string[]): Promise<void> {
	for (const key of keys) {
		await page.keyboard.press(key);
	}
}

export async function runCommand(page: Page, title: string): Promise<void> {
	await page.keyboard.press('ControlOrMeta+Shift+P');
	await page.keyboard.type(title);
	await sleep(KEY_PAUSE_MS);
	await page.keyboard.press('Enter');
}

/** Replaces the word under the cursor (selected with Cmd/Ctrl+D) with `text`. */
export async function replaceWord(page: Page, text: string): Promise<void> {
	await page.keyboard.press('ControlOrMeta+D');
	await page.keyboard.press('Backspace');
	if (text) {
		await page.keyboard.type(text);
	}
	await page.keyboard.press('Escape');
}
