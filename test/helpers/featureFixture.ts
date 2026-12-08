import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lex } from '../../server/src/lexer/lexer.js';
import { Analyzer } from '../../server/src/analysis/analyzer.js';
import { FileStore } from '../../server/src/files/index.js';
import { computeCompletion } from '../../server/src/features/completion/index.js';
import { computeHover } from '../../server/src/features/hover.js';
import { BUNDLED, V1MODEL } from './packs.js';
import { analyzeText } from './analyze.js';
import { diagnosticsOf } from './diagnostics.js';
import type { Cursor } from '../../server/src/features/cursor.js';

export const VIRTUAL = pathToFileURL(path.resolve('__test__.p4')).toString();
export const CURSOR = '▸'; // ▸

export interface Fixture extends Cursor {
	readonly analyzer: Analyzer;
}

/** Prepares a source string, using `▸` to mark the cursor. */
export function fixture(source: string): Fixture {
	const offset = source.indexOf(CURSOR);
	const text = source.replace(CURSOR, '');
	const analyzer = new Analyzer(new FileStore({ userPaths: [], bundledPath: BUNDLED }));
	return {
		analysis: analyzeText(analyzer, VIRTUAL, text, V1MODEL),
		uri: VIRTUAL,
		offset: offset === -1 ? 0 : offset,
		tokens: lex(text).tokens,
		analyzer
	};
}

export function complete(source: string): Array<{ label: string; sortText?: string; detail?: string }> {
	const f = fixture(source);
	return computeCompletion(f, { includePaths: [BUNDLED] });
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
	const contents = hover.contents as { value?: string };
	return contents.value ?? '';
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
