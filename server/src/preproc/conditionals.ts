import type { Span } from '../lexer/token.js';
import type { PreprocDiagnostic } from './types.js';

/** One open `#if`. `taken` is whether any branch has been active, so a later `#elif` stays off. */
interface Frame {
	readonly directiveSpan: Span;
	active: boolean;
	taken: boolean;
	sawElse: boolean;
	/** Start of the current inactive run, if any. */
	inactiveStart?: number;
}

/** The stack of open `#if`/`#ifdef` blocks, and the inactive ranges they leave behind. */
export class ConditionalStack {
	readonly inactiveRanges: Span[] = [];
	private readonly frames: Frame[] = [];

	constructor(private readonly report: (diagnostic: PreprocDiagnostic) => void) {}

	isActive(): boolean {
		return this.frames.every((f) => f.active);
	}

	/** `#if`, `#ifdef` or `#ifndef`; `condition` is only evaluated when the enclosing block is active. */
	open(span: Span, condition: () => boolean): void {
		const parentActive = this.isActive();
		const active = parentActive && condition();
		this.frames.push({ directiveSpan: span, active, taken: active, sawElse: false });
		if (parentActive && !active) {
			this.beginInactive(span.end);
		}
	}

	/** `#elif` (with a condition) or `#else` (without). */
	branch(name: 'elif' | 'else', span: Span, condition?: () => boolean): void {
		const frame = this.frames.at(-1);
		if (!frame) {
			return this.error(span, `\`#${name}\` without a matching \`#if\`.`);
		}
		if (frame.sawElse) {
			return this.error(span, `\`#${name}\` after \`#else\`.`);
		}
		if (name === 'else') {
			frame.sawElse = true;
		}
		this.endInactive(frame, span.start);

		const parentActive = this.frames.slice(0, -1).every((f) => f.active);
		frame.active = parentActive && !frame.taken && (condition ? condition() : true);
		if (frame.active) {
			frame.taken = true;
		} else if (parentActive) {
			this.beginInactive(span.end);
		}
	}

	close(span: Span): void {
		const frame = this.frames.pop();
		if (!frame) {
			return this.error(span, '`#endif` without a matching `#if`.');
		}
		this.endInactive(frame, span.start);
	}

	/** At end of file: close inactive runs and report every `#if` left open. */
	finish(end: number): void {
		for (const frame of this.frames) {
			this.endInactive(frame, end);
			this.error(frame.directiveSpan, 'Unterminated conditional directive; `#endif` is missing.');
		}
	}

	private beginInactive(start: number): void {
		const frame = this.frames.at(-1);
		if (frame && frame.inactiveStart === undefined) {
			frame.inactiveStart = start;
		}
	}

	private endInactive(frame: Frame, end: number): void {
		if (frame.inactiveStart !== undefined && end > frame.inactiveStart) {
			this.inactiveRanges.push({ start: frame.inactiveStart, end });
		}
		frame.inactiveStart = undefined;
	}

	private error(span: Span, message: string): void {
		this.report({ span, message, severity: 'error' });
	}
}
