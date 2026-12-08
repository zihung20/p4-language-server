// Records a window as Chromium draws it, so it needs no screen-recording permission and shows nothing else.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { CDPSession, Page } from 'playwright-core';

const MS_PER_SECOND = 1000;
const JPEG_QUALITY = 95;
const FRAMES_PER_SECOND = 30;
/** x264's quality scale, where lower is better and 18 to 28 is usual; small text needs the sharp end. */
const X264_QUALITY = 22;

interface Frame {
	readonly file: string;
	/** In seconds. */
	readonly time: number;
}

export class ScreenRecording {
	private readonly frames: Frame[] = [];
	private readonly cdp: CDPSession;
	private readonly folder: string;

	private constructor(cdp: CDPSession, folder: string) {
		this.cdp = cdp;
		this.folder = folder;
	}

	/** Starts recording; the frames are kept in `folder`, which is emptied first. */
	static async start(page: Page, folder: string): Promise<ScreenRecording> {
		rmSync(folder, { recursive: true, force: true });
		mkdirSync(folder, { recursive: true });
		const cdp = await page.context().newCDPSession(page);
		const recording = new ScreenRecording(cdp, folder);
		cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
			recording.addFrame(data, metadata.timestamp ?? Date.now() / MS_PER_SECOND);
			void cdp.send('Page.screencastFrameAck', { sessionId });
		});
		await cdp.send('Page.startScreencast', { format: 'jpeg', quality: JPEG_QUALITY });
		return recording;
	}

	/** Stops and writes the video, an mp4, to `file`. */
	async save(file: string): Promise<void> {
		await this.cdp.send('Page.stopScreencast');
		const end = Date.now() / MS_PER_SECOND;
		const list = path.join(this.folder, 'frames.txt');
		writeFileSync(list, this.frameList(end));
		mkdirSync(path.dirname(file), { recursive: true });
		// x264 wants an even width and height, and browsers want yuv420p and the index at the front.
		const evenSize = 'crop=trunc(iw/2)*2:trunc(ih/2)*2';
		const input = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list];
		const video = ['-vf', `${evenSize},fps=${FRAMES_PER_SECOND}`, '-c:v', 'libx264', '-crf', String(X264_QUALITY)];
		execFileSync('ffmpeg', [...input, ...video, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
	}

	private addFrame(jpeg: string, time: number): void {
		const file = `${this.frames.length}.jpg`;
		writeFileSync(path.join(this.folder, file), Buffer.from(jpeg, 'base64'));
		this.frames.push({ file, time });
	}

	/** ffmpeg's list of pictures. Chromium sends one only when the window changes, so each lasts until the next. */
	private frameList(end: number): string {
		const entries = this.frames.map(({ file, time }, i) => {
			const until = this.frames[i + 1]?.time ?? end;
			return `file '${file}'\nduration ${Math.max(until - time, 0)}\n`;
		});
		// The last picture's duration counts only when the picture is named again.
		const last = this.frames.at(-1);
		return entries.join('') + (last ? `file '${last.file}'\n` : '');
	}
}
