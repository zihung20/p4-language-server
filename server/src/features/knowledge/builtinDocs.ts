import type { Analysis, CuratedDoc, Sym } from '../../frontend/index.js';

/** Built-in methods every header, header union and header stack provides. */
export const BUILTIN_METHOD_DOCS: Readonly<Record<string, CuratedDoc>> = {
	isValid: {
		summary: 'Returns whether the header is currently valid.',
		note: 'Reading a field of an invalid header returns undefined data rather than faulting.'
	},
	setValid: {
		summary: 'Marks the header valid. Its fields keep whatever they contained.',
		note: 'Assign every field afterwards; an emitted header with unset fields writes garbage.'
	},
	setInvalid: {
		summary: 'Marks the header invalid, so the deparser will not emit it.'
	},
	push_front: {
		summary: 'Shifts a header stack towards higher indices, making room at index 0.'
	},
	pop_front: {
		summary: 'Shifts a header stack towards lower indices, discarding the front entries.'
	},
	minSizeInBits: { summary: 'Minimum size of the type in bits, as a compile-time constant.' },
	minSizeInBytes: { summary: 'Minimum size of the type in bytes, as a compile-time constant.' },
	maxSizeInBits: { summary: 'Maximum size of the type in bits, as a compile-time constant.' },
	maxSizeInBytes: { summary: 'Maximum size of the type in bytes, as a compile-time constant.' },
	next: {
		summary: 'The next unfilled entry of a header stack. Parser only.',
		note: 'Each `extract(stack.next)` advances the stack; overflowing it rejects the packet.'
	},
	last: { summary: 'The most recently filled entry of a header stack.' },
	lastIndex: { summary: 'Index of the most recently filled entry of a header stack.' },
	size: { summary: 'Number of entries in a header stack, as a compile-time constant.' },
	hit: { summary: 'True when the table lookup found a matching entry.' },
	miss: { summary: 'True when the table lookup found no matching entry.' },
	action_run: {
		summary: 'The action the table ran, for use as the subject of a `switch`.',
		note: 'Only valid as `switch (t.apply().action_run)`; it cannot be stored in a variable.'
	},
	apply: { summary: 'Runs the table lookup and executes the matched action.' }
};

/** What each parameter direction means, for hover and signature help. */
export const DIRECTION_DOCS: Readonly<Record<'in' | 'out' | 'inout', string>> = {
	in: 'Read-only: the callee cannot change it.',
	out: 'Write-only: its value on entry is undefined, and the callee must assign it.',
	inout: 'Read and written: changes are visible to the caller.'
};

/** A curated entry as paragraphs: the summary, then the note if any. */
export function docParts(doc: CuratedDoc | undefined): string[] {
	return doc ? [doc.summary, ...(doc.note ? [doc.note] : [])] : [];
}

/** A symbol's prose as paragraphs: its doc comment, then its pack's `docs.json` entry. */
export function symbolDocParts(analysis: Analysis, symbol: Sym): string[] {
	return [...(symbol.doc ? [symbol.doc] : []), ...docParts(curatedDoc(analysis, symbol.name, symbol.owner?.name))];
}

/** Hover prose from the unit's pack, matched as `owner.member` or a bare name. */
export function curatedDoc(analysis: Analysis, name: string, ownerName?: string): CuratedDoc | undefined {
	const docs = analysis.unit.spec.pack?.docs;
	if (!docs) {
		return undefined;
	}
	return (ownerName ? docs[`${ownerName}.${name}`] : undefined) ?? docs[name];
}
