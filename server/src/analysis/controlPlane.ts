import type * as ast from '../parser/ast.js';
import type { Sym } from './model.js';

/**
 * The name a table, action or value set is known by to the control plane.
 *
 * This is the string that goes in a P4Runtime table entry (`MyIngress.ipv4_lpm`)
 * and the one `p4c` writes into the generated `.p4info.txt`, so showing it on
 * hover saves a round trip through the compiler when writing runtime JSON.
 *
 * Follows Section 18.3 of the spec: the name is the path of enclosing
 * controls and parsers, with `@name` annotations overriding a component and a
 * leading `.` making the annotation absolute.
 */
export function controlPlaneName(symbol: Sym): string | undefined {
	if (!CONTROL_PLANE_KINDS.has(symbol.kind)) return undefined;

	const own = annotationName(symbol);
	if (own?.startsWith('.')) return own.slice(1);

	const parts: string[] = [own ?? symbol.name];

	for (let owner = symbol.owner; owner; owner = owner.owner) {
		if (owner.kind !== 'control' && owner.kind !== 'parser') break;
		const ownerName = annotationName(owner);
		if (ownerName?.startsWith('.')) {
			parts.unshift(ownerName.slice(1));
			break;
		}
		parts.unshift(ownerName ?? owner.name);
	}

	return parts.join('.');
}

const CONTROL_PLANE_KINDS: ReadonlySet<Sym['kind']> = new Set([
	'table',
	'action',
	'valueSet',
	'instance'
]);

/** The string in `@name("...")`, if the declaration carries one. */
export function annotationName(symbol: Sym): string | undefined {
	const annotations = (symbol.node as { annotations?: readonly ast.Annotation[] }).annotations;
	if (!annotations) return undefined;

	for (const annotation of annotations) {
		if (annotation.name.text !== 'name') continue;
		const first = annotation.args[0];
		if (first?.kind === 'StringLiteral') return first.value;
		// Fall back to the raw token text for bodies the expression parser declined.
		const token = annotation.body.find((t) => typeof t.value === 'string');
		if (token) return token.value as string;
	}
	return undefined;
}

/** True when the declaration is annotated `@hidden`, so the control plane cannot see it. */
export function isHidden(symbol: Sym): boolean {
	const annotations = (symbol.node as { annotations?: readonly ast.Annotation[] }).annotations;
	return annotations?.some((a) => a.name.text === 'hidden') ?? false;
}
