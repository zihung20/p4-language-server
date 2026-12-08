// The workspaces the benchmark opens: one program of any size, or a folder of many small projects.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

export interface Workspace {
	readonly folder: string;
	/** The file being edited, relative to `folder`. */
	readonly file: string;
	/** Text in `file` that `statement` is typed after. Only `unknownName` is wrong in it. */
	readonly editAfter: string;
	readonly statement: string;
	readonly unknownName: string;
}

const UNKNOWN_NAME = 'wrong';
const ACTIONS = 8;
const TABLES = 5;
const BLOCKS_PER_FILE = 4;

const times = (n: number, lines: (i: number) => string[]): string[] =>
	Array.from({ length: n }, (_, i) => lines(i)).flat();

/**
 * A parser, a control and a deparser. One header is parsed on some paths only, as in any real program:
 * without one, the header checks have nothing to do.
 */
function block(i: number): string[] {
	return [
		`header h${i}_t { bit<8> a; bit<16> b; bit<32> c; }`,
		`struct s${i}_t { h${i}_t h; h${i}_t opt; bit<8> m; }`,
		`parser P${i}(packet_in p, out s${i}_t s) {`,
		'    state start {',
		'        p.extract(s.h);',
		'        transition select(s.h.a) { 1: more; default: accept; }',
		'    }',
		'    state more {',
		'        p.extract(s.opt);',
		'        transition accept;',
		'    }',
		'}',
		`control C${i}(inout s${i}_t s) {`,
		...times(ACTIONS, (a) => [
			`    action a${a}(bit<8> v) {`,
			`        s.m = v + ${a};`,
			'        s.h.a = s.m;',
			'    }'
		]),
		...times(TABLES, (t) => [
			`    table t${t} {`,
			'        key = { s.h.b: exact; s.m: ternary; }',
			`        actions = { a${t}; a${t + 1}; NoAction; }`,
			`        size = ${1024 + t};`,
			'        default_action = NoAction();',
			'    }'
		]),
		'    apply {',
		'        if (s.opt.isValid()) {',
		'            s.m = s.opt.a;',
		'        }',
		...times(TABLES, (t) => [
			`        if (s.h.isValid() && s.m == ${t}) {`,
			`            t${t}.apply();`,
			'        }'
		]),
		'    }',
		'}',
		`control D${i}(packet_out p, in s${i}_t s) {`,
		'    apply {',
		'        p.emit(s.h);',
		'        p.emit(s.opt);',
		'    }',
		'}'
	];
}

const BLOCK_LINES = block(0).length;

/** An empty folder for one workload. */
function freshFolder(name: string): string {
	const folder = path.resolve('.cache/bench', name);
	rmSync(folder, { recursive: true, force: true });
	mkdirSync(folder, { recursive: true });
	return folder;
}

/** One v1model program of about `lines` lines, in files that its entry includes. */
export function writeProgram(lines: number): Workspace {
	const files = Math.ceil(lines / BLOCK_LINES / BLOCKS_PER_FILE);
	const folder = freshFolder('program');
	const blocks = Array.from({ length: Math.round(lines / BLOCK_LINES) }, (_, i) => block(i));
	const names = Array.from({ length: files }, (_, f) => `part${f}.p4`);
	names.forEach((name, f) => {
		const own = blocks.filter((_, i) => i % files === f);
		writeFileSync(path.join(folder, name), own.flat().join('\n') + '\n');
	});
	const includes = ['<core.p4>', '<v1model.p4>', ...names.map((name) => `"${name}"`)];
	writeFileSync(path.join(folder, 'main.p4'), includes.map((name) => `#include ${name}\n`).join(''));
	return {
		folder,
		file: 'part0.p4',
		editAfter: 's.m = v + 0;',
		statement: ` s.m = ${UNKNOWN_NAME};`,
		unknownName: UNKNOWN_NAME
	};
}

/** A folder of `count` copies of `examples/basic`, each its own project. */
export function writeProjects(count: number): Workspace {
	const folder = freshFolder('projects');
	for (let i = 0; i < count; i++) {
		cpSync('examples/basic', path.join(folder, `project${i}`), { recursive: true });
	}
	return {
		folder,
		file: 'project0/basic.p4',
		editAfter: 'hdr.ipv4.ttl - 1;',
		statement: ` hdr.ipv4.ttl = ${UNKNOWN_NAME};`,
		unknownName: UNKNOWN_NAME
	};
}
