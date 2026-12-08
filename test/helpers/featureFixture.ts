import { MarkupContent, type CompletionItem, type Hover } from 'vscode-languageserver';
import { lex } from '../../server/src/frontend/syntax/unit/lexer/lexer.js';
import { computeCompletion } from '../../server/src/features/completion/index.js';
import { computeHover } from '../../server/src/features/hover/index.js';
import { CORE, V1MODEL } from './packs.js';
import { analyzeSource, VIRTUAL } from './analyze.js';
import { diagnosticsOf } from './diagnostics.js';
import type { Cursor } from '../../server/src/features/cursor.js';

export const CURSOR = '▸';

/** Prepares a v1model source string, using `▸` to mark the cursor. */
export function fixture(source: string): Cursor {
	const offset = source.indexOf(CURSOR);
	const text = source.replace(CURSOR, '');
	return {
		analysis: analyzeSource(text, { pack: V1MODEL }),
		uri: VIRTUAL,
		offset: offset === -1 ? 0 : offset,
		tokens: lex(text).tokens
	};
}

export function complete(source: string): CompletionItem[] {
	const f = fixture(source);
	return computeCompletion(f, { includePaths: [CORE] });
}

export function labels(source: string): string[] {
	return complete(source).map((item) => item.label);
}

/** Labels in the order the client would show them. */
export function ranked(source: string): string[] {
	return complete(source)
		.sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label))
		.map((item) => item.label);
}

export function hoverText(source: string): string {
	const f = fixture(source);
	const hover = computeHover(f);
	if (!hover) {
		return '';
	}
	return markdownOf(hover);
}

/** The Markdown of a hover, or of an item's documentation. */
export function markdownOf(shown: Hover | CompletionItem | undefined | null): string {
	const content = shown && ('contents' in shown ? shown.contents : shown.documentation);
	return MarkupContent.is(content) ? content.value : typeof content === 'string' ? content : '';
}

export function diagnosticCodes(source: string): string[] {
	const f = fixture(source);
	return diagnosticsOf(f.analysis).map((d) => String(d.code));
}

/** A small but complete v1model program with `body` appended. */
export function program(body: string): string {
	return `
#include <core.p4>
#include <v1model.p4>

const bit<16> TYPE_IPV4 = 0x0800;
const bit<16> TYPE_MYTUNNEL = 0x1212;
const bit<9>  CPU_PORT = 255;

header ethernet_t {
    bit<48> dstAddr;
    bit<48> srcAddr;
    bit<16> etherType;
}

header myTunnel_t {
    bit<16> proto_id;
    bit<16> dst_id;
}

header ipv4_t {
    bit<8>  ttl;
    bit<32> dstAddr;
}

struct metadata { }

struct headers {
    ethernet_t ethernet;
    myTunnel_t myTunnel;
    ipv4_t     ipv4;
}
${body}
`;
}
