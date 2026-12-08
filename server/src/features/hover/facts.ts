import {
	buildParserGraph,
	controlPlaneName,
	exprSource,
	resolveAlias,
	type Sym,
	typeToString,
	widthOf
} from '../../frontend/index.js';
import { DIRECTION_DOCS } from '../knowledge/builtinDocs.js';

/**
 * Facts the source states only implicitly: widths, bit offsets, the
 * control-plane name, and the transitions into and out of a parser state.
 */
export function symbolFacts(symbol: Sym): string[] {
	switch (symbol.kind) {
		case 'header':
		case 'struct':
		case 'headerUnion':
			return [structSize(symbol)];
		case 'field':
			return fieldFacts(symbol);
		case 'parameter':
			return directionFact(symbol);
		case 'table':
			return [...tableFacts(symbol), ...controlPlaneFact(symbol)];
		case 'action':
			return controlPlaneFact(symbol);
		case 'state':
			return stateFacts(symbol);
		case 'typedef':
		case 'newtype':
			return aliasFacts(symbol);
		case 'enum':
			return [plural(symbol.memberOrder?.length ?? 0, 'member')];
		default:
			return [];
	}
}

function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

const BITS_PER_BYTE = 8;

function structSize(symbol: Sym): string {
	const bits = widthOf(symbol.type ?? { kind: 'unknown' });
	const fields = plural(symbol.memberOrder?.length ?? 0, 'field');
	if (bits === undefined) {
		return `${fields}, variable width`;
	}
	const bytes = bits / BITS_PER_BYTE;
	const size = Number.isInteger(bytes) ? `(${plural(bytes, 'byte')})` : '— **not byte-aligned**';
	return `${fields}, ${plural(bits, 'bit')} ${size}`;
}

function directionFact(parameter: Sym): string[] {
	const direction = parameter.direction;
	return direction && direction !== 'none' ? [DIRECTION_DOCS[direction]] : [];
}

function fieldFacts(symbol: Sym): string[] {
	const bits = symbol.type ? widthOf(symbol.type) : undefined;
	const pieces: string[] = [];
	if (bits !== undefined) {
		pieces.push(plural(bits, 'bit'));
	}
	if (symbol.bitOffset !== undefined) {
		pieces.push(`at bit offset ${symbol.bitOffset}`);
	}
	if (symbol.owner) {
		pieces.push(`in \`${symbol.owner.name}\``);
	}
	return pieces.length > 0 ? [pieces.join(', ')] : [];
}

function controlPlaneFact(symbol: Sym): string[] {
	const name = controlPlaneName(symbol);
	return name ? [`Control-plane name: \`${name}\``] : [];
}

function stateFacts(state: Sym): string[] {
	const successors = successorsOf(state);
	if (successors.length > 0) {
		return [`Transitions to ${successors.map((target) => `\`${target}\``).join(', ')}`];
	}
	const hasTransition = state.node.kind === 'ParserState' && state.node.transition;
	return hasTransition ? [] : ['**No `transition` statement** — every state needs one.'];
}

function successorsOf(state: Sym): string[] {
	const parser = state.owner?.node;
	if (parser?.kind !== 'ParserDecl') {
		return [];
	}
	const node = buildParserGraph(parser).states.get(state.name);
	return [...(node?.successors ?? [])];
}

function aliasFacts(symbol: Sym): string[] {
	const rendered = typeToString(resolveAlias(symbol.type ?? { kind: 'unknown' }));
	if (rendered === '?') {
		return [];
	}
	if (symbol.kind === 'typedef') {
		return [`Alias for \`${rendered}\`.`];
	}
	return [`A distinct type with the same representation as \`${rendered}\`; assignments need an explicit cast.`];
}

function tableFacts(table: Sym): string[] {
	if (table.node.kind !== 'TableDecl') {
		return [];
	}
	const facts: string[] = [];

	for (const property of table.node.properties) {
		if (property.kind === 'KeyProperty') {
			const keys = property.elements.map(
				(element) => `\`${exprSource(element.expr)}\`: \`${element.matchKind.text}\``
			);
			if (keys.length > 0) {
				facts.push(`Key: ${keys.join(', ')}`);
			}
		}
		if (property.kind === 'ActionsProperty') {
			const actions = property.actions.map((a) => `\`${a.name.text}\``);
			if (actions.length > 0) {
				facts.push(`Actions: ${actions.join(', ')}`);
			}
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'size') {
			facts.push(`Size: ${exprSource(property.value)}`);
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'default_action') {
			facts.push(`Default action: \`${exprSource(property.value)}\``);
		}
	}

	return facts;
}
