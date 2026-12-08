#!/usr/bin/env node
// Prints p4c-style errors for the entry it is given; `--sleep` makes it slow.
const args = process.argv.slice(2);
const entry = args.at(-1) ?? '';
if (args.includes("--sleep")) {
	await new Promise((r) => setTimeout(r, 5000));
}
console.error(`${entry}(3): [--Werror=type-error] error: fake type error`);
console.error(`${entry.replace(/main\.p4$/, 'shared.p4')}(7): [--Wwarn=unused] warning: fake unused`);
