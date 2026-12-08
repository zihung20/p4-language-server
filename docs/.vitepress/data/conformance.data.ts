import { readFileSync } from 'node:fs';
import { defineLoader } from 'vitepress';
import type { KnownFailures, Tier, TierResult } from '../../../test/conformance/knownFailures.ts';

// The coverage that the last `npm run test:conformance -- --update` recorded.
const KNOWN = new URL('../../../test/conformance/known-failures.json', import.meta.url);

type Coverage = Readonly<Record<Tier, string>>;

declare const data: Coverage;
export { data };

const NUMBER = new Intl.NumberFormat('en');
const PERCENT = new Intl.NumberFormat('en', { style: 'percent' });

function coverage({ total, failures }: TierResult): string {
	const passed = total - failures.length;
	return `${NUMBER.format(passed)} of ${NUMBER.format(total)} (${PERCENT.format(passed / total)})`;
}

export default defineLoader({
	watch: ['../../../test/conformance/known-failures.json'],
	load(): Coverage {
		const known: KnownFailures = JSON.parse(readFileSync(KNOWN, 'utf8'));
		return {
			parse: coverage(known.parse),
			resolve: coverage(known.resolve),
			reject: coverage(known.reject)
		};
	}
});
