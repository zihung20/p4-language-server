// Opens the example in a separate, downloaded VS Code with this extension loaded, checks the
// extension activates, and saves screenshots of each feature to docs/public/screenshots/.
//   npm run screenshots                          every picture
//   npm run screenshots -- hover-table rename    only the scenes that take these
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Page } from 'playwright-core';
import {
	goTo as goToIn,
	KEY_PAUSE_MS,
	openFile,
	openVSCode,
	PICKER_MS,
	pickTarget,
	replaceWord,
	runCommand,
	runKeys,
	SETTLE_MS,
	sleep
} from '../vscode/window.ts';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'docs/public/screenshots');
const SCRATCH = path.join(ROOT, '.vscode-test/screenshots');
// Outside the repository, so paths in the pictures (the references peek shows one) are not the developer's own.
const WORKSPACE = path.join(os.tmpdir(), 'p4-screenshots', 'examples');
const FILE = path.join(WORKSPACE, 'basic/basic.p4');
const SHARED = path.join(WORKSPACE, 'two-targets/shared/check.p4');
const BASIC_CONFIG = path.join(WORKSPACE, 'basic/p4project.json');
const WINDOW = { width: 1440, height: 900 };
/** Tab bar plus lines 1 to 13, which hold the `#ifdef` block of the example. */
const INACTIVE_HEIGHT = 320;

async function main(): Promise<void> {
	const scenes = scenesFor(process.argv.slice(2));
	prepareWorkspace();
	const { app, page } = await openVSCode(SCRATCH, WORKSPACE, FILE, WINDOW);
	try {
		mkdirSync(OUT, { recursive: true });
		for (const scene of scenes) {
			await scene.run(page);
		}
		console.log(`Extension activated; screenshots saved to ${path.relative(ROOT, OUT)}/.`);
	} finally {
		await app.close();
	}
}

/** A fresh copy of `examples/`, the folder F5 opens, so typing into it never touches the originals. */
function prepareWorkspace(): void {
	rmSync(WORKSPACE, { recursive: true, force: true });
	cpSync(path.join(ROOT, 'examples'), WORKSPACE, { recursive: true });
}

/** Puts the cursor at the `▸` of `needle` in basic.p4. */
const goTo = (page: Page, needle: string): Promise<void> => goToIn(page, needle, FILE);

interface Scene {
	/** The pictures it saves, by file name without `.png`. */
	readonly pictures: readonly string[];
	/** Starts and ends with basic.p4 open as on disk. */
	readonly run: (page: Page) => Promise<void>;
}

const SCENES: readonly Scene[] = [
	{
		pictures: ['highlighting', 'inactive-undefined', 'inactive-defined'],
		run: async (page) => {
			await goTo(page, '#ifdef LARGE_TABLES');
			await shot(page, 'highlighting', '.part.editor');
			// The `#ifdef` block before and after LARGE_TABLES is set, as examples/basic/p4project.json shows.
			await shotTop(page, 'inactive-undefined', INACTIVE_HEIGHT);
			const config = readFileSync(BASIC_CONFIG, 'utf8');
			await writeConfig(config.replace('// "defines"', '"defines"'));
			await shotTop(page, 'inactive-defined', INACTIVE_HEIGHT);
			await writeConfig(config);
		}
	},
	{
		pictures: ['colours-parser', 'colours-control'],
		run: async (page) => {
			await goTo(page, 'state parse_ethernet');
			await shot(page, 'colours-parser', '.part.editor');
			await goTo(page, 'table ipv4_lpm');
			await shot(page, 'colours-control', '.part.editor');
		}
	},
	{
		pictures: ['hover-table', 'hover-field'],
		run: async (page) => {
			await goTo(page, 'ip▸v4_lpm.apply');
			await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
			await shot(page, 'hover-table', '.part.editor');
			await goTo(page, 'hdr.ipv4.▸ttl = hdr.ipv4.ttl');
			await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
			await shot(page, 'hover-field', '.part.editor');
		}
	},
	{
		pictures: ['completion-transition'],
		run: async (page) => {
			// `transition accept;` becomes `transition ▸;`.
			await goTo(page, 'transition ▸accept;\n    }\n\n    // User-defined');
			await replaceWord(page, '');
			await page.keyboard.press('Control+Space');
			await shot(page, 'completion-transition', '.part.editor');
			await revert(page);
		}
	},
	{
		pictures: ['completion-members'],
		run: async (page) => {
			// `hdr.ipv4.ttl - 1` becomes `hdr.ipv4.▸ - 1`.
			await goTo(page, 'hdr.ipv4.▸ttl - 1');
			await replaceWord(page, '');
			await page.keyboard.press('Control+Space');
			await shot(page, 'completion-members', '.part.editor');
			await revert(page);
		}
	},
	{
		pictures: ['completion-template'],
		run: async (page) => {
			// `ta` typed on the indented blank line two above `action myTunnel_forward`.
			await goTo(page, 'action myTunnel_forward');
			await runKeys(page, ['ArrowUp', 'ArrowUp', 'End']);
			await page.keyboard.type('ta');
			await page.keyboard.press('Control+Space');
			await shot(page, 'completion-template', '.part.editor');
			await revert(page);
		}
	},
	{
		pictures: ['diagnostics', 'problem-p4'],
		run: async (page) => {
			// Pointing the arm at `accept` leaves the `parse_ipv4` state unreachable.
			await goTo(page, 'TYPE_IPV4: ▸parse_ipv4;');
			await replaceWord(page, 'accept');
			await runCommand(page, 'View: Focus Problems');
			await shot(page, 'diagnostics', '.monaco-workbench');
			await runCommand(page, 'View: Focus Active Editor Group');
			await goTo(page, 'state pa▸rse_ipv4');
			await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
			await shot(page, 'problem-p4', '.part.editor');
			await revert(page);
		}
	},
	{
		pictures: ['context-menu', 'references', 'rename'],
		run: async (page) => {
			// Navigation on `TYPE_IPV4` in the parser's select.
			await goTo(page, 'TY▸PE_IPV4: parse_ipv4;');
			await page.keyboard.press('Shift+F10');
			await shot(page, 'context-menu', '.part.editor');
			await page.keyboard.press('Escape');
			await page.keyboard.press('Shift+F12');
			await shot(page, 'references', '.part.editor');
			await page.keyboard.press('Escape');
			await page.keyboard.press('F2');
			await sleep(KEY_PAUSE_MS);
			await page.keyboard.type('ETHERTYPE_IPV4');
			await shot(page, 'rename', '.part.editor');
			await page.keyboard.press('Escape');
		}
	},
	{
		pictures: ['definition'],
		run: async (page) => {
			await goTo(page, 'sta▸ndard_metadata_t');
			await page.keyboard.press('F12');
			await shot(page, 'definition', '.part.editor');
			await page.keyboard.press('ControlOrMeta+W');
			await sleep(PICKER_MS);
		}
	},
	{
		// Last: it closes the panel and side bar and leaves another file open.
		pictures: [
			'two-targets-bmv2',
			'select-target',
			'two-targets-tofino',
			'problem-device',
			'status-other-target',
			'status-standalone'
		],
		run: captureTargets
	}
];

/** The scenes that save any of `wanted`, or every scene when it is empty. */
function scenesFor(wanted: readonly string[]): Scene[] {
	const known = SCENES.flatMap((scene) => scene.pictures);
	const unknown = wanted.filter((name) => !known.includes(name));
	if (unknown.length > 0) {
		throw new Error(`No picture named ${unknown.join(', ')}. The pictures are: ${known.join(', ')}.`);
	}
	return wanted.length === 0
		? [...SCENES]
		: SCENES.filter((scene) => scene.pictures.some((name) => wanted.includes(name)));
}

/** The two-targets example in the whole window, with the side bar and panel closed so the status bar reads clearly. */
async function captureTargets(page: Page): Promise<void> {
	// Written now so Quick Open has found it by the end of this scene.
	writeFileSync(path.join(WORKSPACE, 'scratch.p4'), 'const bit<8> ANSWER = 42;\n');
	await runCommand(page, 'View: Close Panel');
	await runCommand(page, 'View: Close Primary Side Bar');
	await openFile(page, 'two-targets/shared/check.p4');
	await goToIn(page, 'size = ▸SIZE', SHARED);
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await shot(page, 'two-targets-bmv2', '.monaco-workbench');

	await runCommand(page, 'P4: Select Target');
	await shot(page, 'select-target', '.monaco-workbench');
	await pickTarget(page, 'tofino');
	await goToIn(page, 'size = ▸SIZE', SHARED);
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await shot(page, 'two-targets-tofino', '.monaco-workbench');
	await goToIn(page, 'hdr.▸arp.protoType', SHARED);
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await shot(page, 'problem-device', '.part.editor');

	// A file only the other target uses: tofino's pipeline while bmv2 is picked.
	await runCommand(page, 'P4: Select Target');
	await pickTarget(page, 'bmv2');
	await openFile(page, 'two-targets/targets/tofino/pipeline.p4');
	await page.locator('.statusbar-item', { hasText: /^P4: / }).first().hover();
	await shot(page, 'status-other-target', '.monaco-workbench');

	await openFile(page, 'scratch.p4');
	await shot(page, 'status-standalone', '.monaco-workbench');
}

/** Writes examples/basic/p4project.json and waits for the server to read the project again. */
async function writeConfig(text: string): Promise<void> {
	writeFileSync(BASIC_CONFIG, text);
	await sleep(SETTLE_MS * 2);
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

/** The top `height` pixels of the editor, for a picture of a few lines. */
async function shotTop(page: Page, name: string, height: number): Promise<void> {
	await sleep(SETTLE_MS);
	const box = await page.locator('.part.editor').first().boundingBox();
	if (!box) {
		throw new Error('The editor is not on screen.');
	}
	await page.screenshot({
		path: path.join(OUT, `${name}.png`),
		clip: { x: box.x, y: box.y, width: box.width / 2, height }
	});
	console.log(`  ${name}.png`);
}

await main();
