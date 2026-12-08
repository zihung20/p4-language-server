import { CompletionItemKind, InsertTextFormat, type CompletionItem } from 'vscode-languageserver';
import type { Analysis, AnnotationDoc } from '../../frontend/index.js';
import { SORT } from './items.js';

/** Annotations p4c understands on any target; a pack's own are offered before them. */
const STANDARD_ANNOTATIONS: readonly AnnotationDoc[] = [
	{ name: 'name', description: 'override the control-plane name', snippet: 'name("${1:control_plane_name}")' },
	{ name: 'hidden', description: 'hide from the control plane' },
	{ name: 'tableonly', description: 'action may only be a table entry, never the default action' },
	{ name: 'defaultonly', description: 'action may only be the default action' },
	{ name: 'optional', description: 'parameter may be omitted' },
	{ name: 'deprecated', description: 'mark as deprecated', snippet: 'deprecated("${1:use X instead}")' },
	{ name: 'noWarn', description: 'suppress a compiler warning', snippet: 'noWarn("${1:unused}")' },
	{ name: 'pure', description: 'extern function has no side effects' },
	{ name: 'noSideEffects', description: 'extern function does not modify state' },
	{ name: 'atomic', description: 'execute the block atomically' },
	{ name: 'match', description: 'override the match kind of a key', snippet: 'match(${1:ternary})' },
	{ name: 'priority', description: 'set an entry priority', snippet: 'priority(${1:1})' }
];

/** Digits in an annotation's position, so the list keeps its order when sorted as text. */
const POSITION_DIGITS = 2;

export function annotations(analysis: Analysis): CompletionItem[] {
	const packAnnotations = analysis.unit.spec.pack?.annotations ?? [];
	const known: readonly AnnotationDoc[] = [...packAnnotations, ...STANDARD_ANNOTATIONS];
	return known.map(({ name, description, snippet }, position) => ({
		label: name,
		kind: CompletionItemKind.Property,
		detail: description,
		...(snippet ? { insertText: snippet, insertTextFormat: InsertTextFormat.Snippet } : {}),
		sortText: SORT.normal + position.toString().padStart(POSITION_DIGITS, '0')
	}));
}
