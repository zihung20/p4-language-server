/**
 * Extracts per-construct documentation from the P4_16 specification HTML into a
 * JSON file the language server ships.
 *
 * The spec is a 3.6 MB Madoko-generated document whose headings carry stable
 * `id="sec-*"` anchors and a `data-heading-depth`, which is enough to slice it
 * into sections without a real HTML parser. Running this at build time keeps the
 * HTML itself out of the packaged extension.
 *
 *   node tools/gen-spec-docs.ts [path/to/spec.html]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const SPEC = process.argv[2] ?? 'P4-16-spec-v1.2.5.html';
const OUT = 'server/src/knowledge/spec-docs.json';

/**
 * Maps a P4 construct to the spec section that explains it.
 *
 * Keys are matched against the keyword or contextual keyword under the cursor.
 */
const CONSTRUCTS = {
	// parser
	transition: 'sec-transition',
	select: 'sec-select',
	state: 'sec-parser-states',
	parser: 'sec-parser-decl',
	accept: 'sec-parser-abstract-machine',
	reject: 'sec-parser-abstract-machine',
	verify: 'sec-verify',
	extract: 'sec-packet-extract-one',
	lookahead: 'sec-packet-lookahead',
	advance: 'sec-skip-bits',
	emit: 'sec-deparse-insert',
	value_set: 'sec-value-set',

	// control and tables
	control: 'sec-control',
	action: 'sec-actions',
	table: 'sec-tables',
	apply: 'sec-invoke-mau',
	key: 'sec-table-keys',
	actions: 'sec-table-action-list',
	default_action: 'sec-default-action',
	entries: 'sec-entries',
	size: 'sec-size-table-property',
	priority: 'sec-entry-priorities',
	exact: 'sec-table-keys',
	ternary: 'sec-table-keys',
	lpm: 'sec-table-keys',
	range: 'sec-table-keys',
	optional: 'sec-table-keys',
	selector: 'sec-table-keys',
	match_kind: 'sec-match-kind-type',

	// types
	header: 'sec-header-types',
	header_union: 'sec-header-unions',
	struct: 'sec-struct-types',
	enum: 'sec-enum-types',
	typedef: 'sec-typedef',
	type: 'sec-newtype',
	bit: 'sec-unsigned-integers',
	int: 'sec-signed-integers',
	varbit: 'sec-dynamically-sized-integers',
	bool: 'sec-bool-type',
	error: 'sec-the-error-type',
	string: 'sec-string-type',
	void: 'sec-the-void-type',
	tuple: 'sec-tuple-types',
	list: 'sec-list-types',
	extern: 'sec-extern-objects',
	package: 'sec-pkg-types',

	// statements
	if: 'sec-cond-stmt',
	else: 'sec-cond-stmt',
	switch: 'sec-switch-stmt',
	return: 'sec-return-stmt',
	exit: 'sec-exit-stmt',
	const: 'sec-constants',

	// directions and modifiers
	in: 'sec-parameterization',
	out: 'sec-parameterization',
	inout: 'sec-parameterization',
	abstract: 'sec-abstract-methods',

	// built-in methods
	isValid: 'sec-ops-on-hdrs',
	setValid: 'sec-ops-on-hdrs',
	setInvalid: 'sec-ops-on-hdrs',
	push_front: 'sec-expr-hs',
	pop_front: 'sec-expr-hs',
	minSizeInBits: 'sec-minsizeinbits',
	minSizeInBytes: 'sec-minsizeinbits',
	action_run: 'sec-switch-statement-with-action_run-expression',

	// naming
	name: 'sec-name-annotations'
};

const CODE_FENCE = '```';

const html = readFileSync(SPEC, 'utf8');

/** Index every heading: id, depth, position, and title. */
const headings = [];
const headingRe = /id="(sec-[^"]+)"[^>]*data-heading-depth="(\d+)"[^>]*>/g;
for (let match; (match = headingRe.exec(html));) {
	headings.push({
		id: match[1],
		depth: Number(match[2]),
		start: match.index,
		contentStart: headingRe.lastIndex
	});
}

if (headings.length === 0) {
	console.error(`No spec headings found in ${SPEC}. Is this the Madoko-generated HTML?`);
	process.exit(1);
}

const byId = new Map(headings.map((h) => [h.id, h]));

const docs: Record<string, { title: string; section?: string; anchor: string; body: string }> = {};
let missing = 0;

for (const [construct, anchor] of Object.entries(CONSTRUCTS)) {
	const heading = byId.get(anchor);
	if (!heading) {
		console.warn(`  ! no section ${anchor} for "${construct}"`);
		missing++;
		continue;
	}

	// A section's prose runs until the next heading of any depth.
	const index = headings.indexOf(heading);
	const end = index + 1 < headings.length ? headings[index + 1]!.start : html.length;

	const section = toMarkdown(html.slice(heading.contentStart, end));
	if (!section.body) {
		console.warn(`  ! empty section ${anchor} for "${construct}"`);
		missing++;
		continue;
	}

	docs[construct] = {
		title: section.title,
		...(sectionNumber(section.title) ? { section: sectionNumber(section.title) } : {}),
		anchor,
		body: section.body
	};
}

writeFileSync(OUT, JSON.stringify(docs, null, '\t') + '\n');
console.log(
	`Wrote ${OUT}: ${Object.keys(docs).length} constructs from ${headings.length} spec sections` + (missing ? ` (${missing} unmapped)` : '')
);

// ------------------------------------------------------------------ helpers

function sectionNumber(title: string): string | undefined {
	const match = /^([0-9]+(?:\.[0-9]+)*|[A-Z])\./.exec(title);
	return match ? match[1] : undefined;
}

/**
 * Converts a slice of spec HTML to Markdown.
 *
 * The heading's own title is the first line of its content, since the spec
 * wraps the section number in a nested span that the heading regex cannot see
 * past. Grammar productions are dropped: the spec introduces most constructs
 * with a YACC block, which is the least useful thing to put in a hover card.
 */
function toMarkdown(fragment: string): { title: string; body: string } {
	let text = fragment;

	// Figures and tables do not survive the trip to a hover card.
	text = text.replace(/<table[\s\S]*?<\/table>/g, '');
	text = text.replace(/<svg[\s\S]*?<\/svg>/g, '');

	// Both kinds of code are replaced by placeholders before tags are stripped,
	// so that a decoded `bit<W>` is not mistaken for markup on the way out.
	const blocks: string[] = [];
	const spans: string[] = [];

	text = text.replace(
		/<(?:pre|div)[^>]*class="[^"]*(?:p4example|pre|snippet)[^"]*"[^>]*>([\s\S]*?)<\/(?:pre|div)>/g,
		(_, inner: string) => {
			const code = decode(inner.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')).trim();
			if (!code || isGrammarProduction(code)) {
				return '';
			}
			blocks.push(code);
			return ` @@BLOCK${blocks.length - 1}@@ `;
		}
	);

	text = text.replace(/<code[^>]*>([\s\S]*?)<\/code>/g, (_, inner: string) => {
		const code = decode(inner.replace(/<[^>]+>/g, '')).trim();
		if (!code) {
			return '';
		}
		spans.push(code);
		return `@@SPAN${spans.length - 1}@@`;
	});

	text = text.replace(/<li[^>]*>/g, '\n- ');
	text = text.replace(/<\/p>|<br\s*\/?>/g, '\n');
	text = text.replace(/<[^>]+>/g, '');
	text = decode(text);
	text = text
		.replace(/[ \t]+/g, ' ')
		.replace(/\n{3,}/g, '\n\n')
		.trim();

	// The first line is the heading itself.
	const newline = text.indexOf('\n');
	const title = (newline === -1 ? text : text.slice(0, newline)).trim();
	let body = newline === -1 ? '' : text.slice(newline + 1).trim();

	// Keep hover short: the first two paragraphs carry the definition. Figure
	// captions are dropped, since the figure itself cannot come along.
	const paragraphs = body
		.split(/\n\n+/)
		.map((p) => p.replace(/^Figure\s+\d+\.[^\n]*\n?/, '').trim())
		.filter((p) => p.length > 0 && !/^Figure\s+\d+\./.test(p));
	body = paragraphs.slice(0, 2).join('\n\n');

	body = body.replace(/@@BLOCK(\d+)@@/g, (_, index: string) => {
		const code = blocks[Number(index)];
		return code ? `\n\n${CODE_FENCE}p4\n${code}\n${CODE_FENCE}\n` : '';
	});
	const restore = (value: string): string =>
		value.replace(/@@SPAN(\d+)@@/g, (_, index: string) => '`' + (spans[Number(index)] ?? '') + '`');

	return {
		title: restore(title),
		body: restore(body)
			.replace(/\n{3,}/g, '\n\n')
			.trim()
			.slice(0, 900)
	};
}

/** True for a YACC/bison production block, which the spec uses to state syntax. */
function isGrammarProduction(code: string): boolean {
	return /\n\s*[:|]\s/.test(code) || (/;\s*$/.test(code) && /^\w+\s*\n\s*:/.test(code));
}

function decode(text: string): string {
	return text
		.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
		.replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&nbsp;/g, ' ')
		.replace(/&mdash;/g, '—')
		.replace(/&ndash;/g, '–')
		.replace(/&amp;/g, '&');
}
