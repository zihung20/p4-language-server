// Generates the large benchmark project: one v1model entry including FILES parts,
// each a control with 40 actions and 20 tables, about 20k lines in all.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

export const FILES = 60;

function part(i: number): string {
	const lines = [`header h${i}_t { bit<8> a; bit<16> b; bit<32> c; }`, `struct s${i}_t { h${i}_t h; bit<8> m; }`];
	lines.push(`control C${i}(inout s${i}_t s) {`);
	for (let a = 0; a < 40; a++) {
		lines.push(`    action a${a}(bit<8> v) {`, `        s.m = v + ${a};`, `        s.h.a = s.m;`, `    }`);
	}
	for (let t = 0; t < 20; t++) {
		lines.push(
			`    table t${t} {`,
			`        key = { s.h.b: exact; s.m: ternary; }`,
			`        actions = { a${t}; a${t + 1}; NoAction; }`,
			`        size = ${1024 + t};`,
			`        default_action = NoAction();`,
			`    }`
		);
	}
	lines.push('    apply {');
	for (let t = 0; t < 20; t++) {
		lines.push(`        if (s.h.isValid() && s.m == ${t}) {`, `            t${t}.apply();`, `        }`);
	}
	lines.push('    }', '}');
	return lines.join('\n') + '\n';
}

/** Writes the project under `dir` and returns how many lines the parts hold. */
export function writeLargeProject(dir: string): number {
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const parts = Array.from({ length: FILES }, (_, i) => part(i));
	parts.forEach((text, i) => writeFileSync(path.join(dir, `part${i}.p4`), text));
	const includes = parts.map((_, i) => `#include "part${i}.p4"`);
	writeFileSync(path.join(dir, 'main.p4'), ['#include <core.p4>', '#include <v1model.p4>', ...includes].join('\n') + '\n');
	writeFileSync(path.join(dir, 'p4project.json'), JSON.stringify({ targets: { bmv2: { pack: 'v1model', entries: ['main.p4'] } } }));
	return parts.reduce((n, text) => n + text.split('\n').length, 0);
}
