import type { Sym } from '../../frontend/index.js';
import specDocs from './spec-docs.json';

/** One section of the P4-16 specification, as extracted by `node tools/generateSpecDocs.ts`. */
interface SpecEntry {
	readonly title: string;
	readonly section?: string;
	readonly anchor: string;
	readonly body: string;
}

const SPEC: Readonly<Record<string, SpecEntry>> = specDocs;
const SPEC_URL = 'https://p4.org/p4-spec/docs/P4-16-v1.2.5.html';

/** The spec section that introduces each kind of declaration, by its keyword. */
const SPEC_KEY_BY_KIND: Partial<Record<Sym['kind'], string>> = {
	header: 'header',
	headerUnion: 'header_union',
	struct: 'struct',
	enum: 'enum',
	typedef: 'typedef',
	newtype: 'type',
	extern: 'extern',
	parser: 'parser',
	parserType: 'parser',
	control: 'control',
	controlType: 'control',
	package: 'package',
	action: 'action',
	table: 'table',
	state: 'state',
	matchKind: 'match_kind',
	valueSet: 'value_set'
};

/** The spec's text for a keyword or construct, as Markdown. */
export function specBody(key: string): string | undefined {
	return SPEC[key]?.body;
}

/** The spec key for a declaration of this kind, if the spec has a section for it. */
export function specKeyOf(kind: Sym['kind']): string | undefined {
	return SPEC_KEY_BY_KIND[kind];
}

/** A Markdown link to the spec section for `key`, or `''` when there is none. */
export function specLink(key: string | undefined): string {
	const entry = key === undefined ? undefined : SPEC[key];
	if (!entry) {
		return '';
	}
	const label = entry.section ? `§${entry.section} ${stripSectionNumber(entry.title)}` : entry.title;
	return `_[${label}](${SPEC_URL}#${entry.anchor}) in the P4₁₆ specification._`;
}

function stripSectionNumber(title: string): string {
	return title.replace(/^[0-9A-Z][0-9.]*\.\s*/, '');
}
