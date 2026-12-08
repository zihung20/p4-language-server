import type * as ast from '../../syntax/ast/ast.js';
import type { Sym } from '../binder/model.js';

/**
 * The name a table, action or value set has in P4Runtime and `.p4info.txt`:
 * the path of enclosing controls, with `@name` overriding a part (spec 18.3).
 */
export function controlPlaneName(symbol: Sym): string | undefined {
	if (!CONTROL_PLANE_KINDS.has(symbol.kind)) {
		return undefined;
	}

	const own = annotationName(symbol);
	if (own?.startsWith('.')) {
		return own.slice(1);
	}

	const parts: string[] = [own ?? symbol.name];

	for (let owner = symbol.owner; owner; owner = owner.owner) {
		if (owner.kind !== 'control' && owner.kind !== 'parser') {
			break;
		}
		const ownerName = annotationName(owner);
		if (ownerName?.startsWith('.')) {
			parts.unshift(ownerName.slice(1));
			break;
		}
		parts.unshift(ownerName ?? owner.name);
	}

	return parts.join('.');
}

const CONTROL_PLANE_KINDS: ReadonlySet<Sym['kind']> = new Set(['table', 'action', 'valueSet', 'instance']);

export function findAnnotation(symbol: Sym, name: string): ast.Annotation | undefined {
	const annotations = 'annotations' in symbol.node ? symbol.node.annotations : undefined;
	return annotations?.find((annotation) => annotation.name.text === name);
}

/** The string in `@name("...")`, if the declaration carries one. */
export function annotationName(symbol: Sym): string | undefined {
	const annotation = findAnnotation(symbol, 'name');
	const first = annotation?.args[0];
	if (first?.kind === 'StringLiteral') {
		return first.value;
	}
	// Fall back to the raw token text for bodies the expression parser declined.
	const value = annotation?.body.find((token) => typeof token.value === 'string')?.value;
	return typeof value === 'string' ? value : undefined;
}
