// Records the docs' videos: a scripted developer at work in VS Code, saved to docs/public/videos/.
//   npm run videos                 every video
//   npm run videos -- editing      only this one
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { Page } from 'playwright-core';
import { writeProgram } from '../../test/bench/workload.ts';
import { ScreenRecording } from './screenRecording.ts';
import {
	goTo,
	KEY_PAUSE_MS,
	openFile,
	openVSCode,
	pickTarget,
	runCommand,
	runKeys,
	SETTLE_MS,
	sleep
} from '../vscode/window.ts';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'docs/public/videos');
const SCRATCH = path.join(ROOT, '.vscode-test/videos');
const FRAMES = path.join(ROOT, '.vscode-test/video-frames');
// Outside the repository, so paths in the videos are not the developer's own.
const WORKSPACE = '/tmp/p4-videos/examples';
/** Small, so the code stays readable when a page shows the video scaled down. */
const WINDOW = { width: 1100, height: 720 };
/** Between two keys, as a person types. */
const TYPING_MS = 80;
/** Long enough to read a caption and look at what it describes. */
const READ_MS = 3000;
/** Short, since this video is about speed, yet long enough to see the result. */
const GLANCE_MS = 2500;
const LARGE_LINES = 100_000;
const LARGE_FILE = 'large.p4';

interface Video {
	readonly name: string;
	/** Fills the empty workspace folder. */
	readonly prepare: () => void;
	/** The file open at the start, relative to the workspace. */
	readonly file: string;
	readonly play: (page: Page) => Promise<void>;
}

const VIDEOS: readonly Video[] = [
	{
		name: 'editing',
		prepare: () => cpSync(path.join(ROOT, 'examples'), WORKSPACE, { recursive: true }),
		file: 'basic/basic.p4',
		play: async (page) => {
			await lookAround(page);
			await dropExpiredPackets(page);
			await renameConstant(page);
			await switchTarget(page);
		}
	},
	{
		name: 'large-program',
		prepare: writeLargeProgram,
		file: LARGE_FILE,
		play: editLargeProgram
	}
];

async function main(): Promise<void> {
	for (const video of videosNamed(process.argv.slice(2))) {
		await record(video);
	}
}

function videosNamed(wanted: readonly string[]): readonly Video[] {
	const known = VIDEOS.map(({ name }) => name);
	const unknown = wanted.filter((name) => !known.includes(name));
	if (unknown.length > 0) {
		throw new Error(`No video named ${unknown.join(', ')}. The videos are: ${known.join(', ')}.`);
	}
	return wanted.length === 0 ? VIDEOS : VIDEOS.filter(({ name }) => wanted.includes(name));
}

async function record({ name, prepare, file, play }: Video): Promise<void> {
	rmSync(WORKSPACE, { recursive: true, force: true });
	prepare();
	const { app, page } = await openVSCode(SCRATCH, WORKSPACE, workspaceFile(file), WINDOW);
	try {
		await runCommand(page, 'View: Close Primary Side Bar');
		await sleep(SETTLE_MS);
		const recording = await ScreenRecording.start(page, FRAMES);
		await play(page);
		await recording.save(path.join(OUT, `${name}.mp4`));
		console.log(`  ${name}.mp4`);
	} finally {
		await app.close();
	}
}

const workspaceFile = (relative: string): string => path.join(WORKSPACE, relative);
const BASIC = workspaceFile('basic/basic.p4');

async function lookAround(page: Page): Promise<void> {
	await caption(page, 'Hover a table to see its key and actions');
	await goTo(page, 'ip▸v4_lpm.apply', BASIC);
	await hover(page);
	await caption(page, 'Go to Definition opens it');
	await goTo(page, 'ip▸v4_lpm.apply', BASIC);
	await sleep(KEY_PAUSE_MS);
	await page.keyboard.press('F12');
	await sleep(READ_MS);
}

/** Types an `if` into the ingress control of the open copy of basic.p4, with a typo on the way. */
async function dropExpiredPackets(page: Page): Promise<void> {
	await goTo(page, '== TYPE_IPV4) {▸', path.join(ROOT, 'examples/basic/basic.p4'));
	await caption(page, 'Completion lists the fields of the header');
	await type(page, '\nif (hdr.ipv4.');
	await sleep(READ_MS);
	await type(page, 'tt');
	await sleep(KEY_PAUSE_MS);
	await page.keyboard.press('Tab');
	await type(page, ' == 0) {\n');
	await caption(page, 'A mistake is underlined as you type');
	await type(page, 'dropp();');
	await sleep(READ_MS);
	await caption(page, 'Fixing it clears the error');
	await runKeys(page, ['ArrowLeft', 'ArrowLeft', 'ArrowLeft']);
	await page.keyboard.press('Backspace');
	await sleep(READ_MS);
}

async function renameConstant(page: Page): Promise<void> {
	await caption(page, 'Rename a constant and every use of it');
	await goTo(page, 'TY▸PE_IPV4: parse_ipv4;', BASIC);
	await page.keyboard.press('F2');
	await sleep(SETTLE_MS);
	await type(page, 'ETHERTYPE_IPV4');
	await page.keyboard.press('Enter');
	await sleep(SETTLE_MS);
	await goTo(page, 'TYPE_IPV4 = 0x800', BASIC);
	await sleep(READ_MS);
}

async function switchTarget(page: Page): Promise<void> {
	const shared = workspaceFile('two-targets/shared/check.p4');
	await openFile(page, 'two-targets/shared/check.p4');
	await caption(page, 'This file is built for two devices. For bmv2, SIZE is 128');
	await goTo(page, 'size = ▸SIZE', shared);
	await hover(page);
	await caption(page, 'Select another target');
	await runCommand(page, 'P4: Select Target');
	await pickTarget(page, 'tofino');
	await caption(page, 'For tofino, SIZE is 64');
	await goTo(page, 'size = ▸SIZE', shared);
	await hover(page);
}

/** The benchmark's program as a single file, so the line numbers show its length. */
function writeLargeProgram(): void {
	const { folder } = writeProgram(LARGE_LINES);
	const parts = readdirSync(folder).filter((name) => name.startsWith('part'));
	const code = parts.map((name) => readFileSync(path.join(folder, name), 'utf8')).join('');
	mkdirSync(WORKSPACE, { recursive: true });
	writeFileSync(workspaceFile(LARGE_FILE), `#include <core.p4>\n#include <v1model.p4>\n${code}`);
}

/** Types a statement into the last control, with a mistake on the way. */
async function editLargeProgram(page: Page): Promise<void> {
	const file = workspaceFile(LARGE_FILE);
	const text = readFileSync(file, 'utf8');
	const lastControl = text.slice(text.lastIndexOf('control C')).split('\n', 1)[0] ?? '';
	await goTo(page, `${lastControl}\n    action a0(bit<8> v) {▸`, file);
	await caption(page, `Typing in a program of ${LARGE_LINES.toLocaleString('en')} lines`);
	await type(page, '\ns.');
	await sleep(GLANCE_MS);
	await type(page, 'm = vv;');
	await sleep(GLANCE_MS);
	await runKeys(page, ['ArrowLeft', 'Backspace']);
	await sleep(GLANCE_MS);
}

/** Shows the hover at the cursor long enough to read. */
async function hover(page: Page): Promise<void> {
	await runKeys(page, ['ControlOrMeta+K', 'ControlOrMeta+I']);
	await sleep(READ_MS);
	await page.keyboard.press('Escape');
}

async function type(page: Page, text: string): Promise<void> {
	await page.keyboard.type(text, { delay: TYPING_MS });
}

/** Shows `text` at the top, clear of the player's controls, until the next caption. */
async function caption(page: Page, text: string): Promise<void> {
	await page.evaluate((words) => {
		const id = 'video-caption';
		const box = document.getElementById(id) ?? document.body.appendChild(document.createElement('div'));
		box.id = id;
		box.textContent = words;
		Object.assign(box.style, {
			position: 'fixed',
			top: '80px',
			right: '24px',
			padding: '10px 20px',
			borderRadius: '8px',
			background: '#ffffff',
			color: '#191919',
			font: '600 18px system-ui',
			zIndex: '100000',
			pointerEvents: 'none'
		});
	}, text);
	await sleep(SETTLE_MS);
}

await main();
