import type * as ast from '../../parser/ast/index.js';
import { UNKNOWN, lookup, type Scope, type Type } from '../model.js';
import type { BindState } from './state.js';
import { resolveExpr } from './resolveExpressions.js';

/** Resolves type syntax to types. */

export function resolveType(b: BindState, node: ast.TypeNode | undefined, scope: Scope): Type {
	if (!node) {
		return UNKNOWN;
	}

	switch (node.kind) {
		case 'BaseType': {
			// Resolve the width expression as well as evaluating it, so that a
			// width written as a constant name (`bit<WIDTH>`) is navigable and
			// gets renamed along with every other use.
			if (node.size) {
				resolveExpr(b, node.size, scope);
			}
			const width = node.size ? constantValue(b, node.size, scope) : undefined;
			switch (node.name) {
				case 'bit':
					return width === undefined ? { kind: 'bit' } : { kind: 'bit', width };
				case 'int':
					return width === undefined ? { kind: 'int' } : { kind: 'int', width };
				case 'varbit':
					return width === undefined ? { kind: 'varbit' } : { kind: 'varbit', width };
				case 'bool':
					return { kind: 'bool' };
				case 'error':
					return { kind: 'error' };
				case 'match_kind':
					return { kind: 'matchKind' };
				case 'string':
					return { kind: 'string' };
				case 'void':
					return { kind: 'void' };
			}
			return UNKNOWN;
		}

		case 'TypeName': {
			const symbol = b.resolveName(scope, node.name);
			b.reference(node.name, symbol, 'type');
			if (!symbol) {
				b.unresolved(node.name, 'type', 'unknown-type');
				return UNKNOWN;
			}
			return { kind: 'named', symbol };
		}

		case 'SpecializedType': {
			const base = resolveType(b, node.base, scope);
			const args = node.args.map((arg) => resolveType(b, arg, scope));
			return base.kind === 'named' ? { kind: 'named', symbol: base.symbol, args } : base;
		}

		case 'HeaderStackType': {
			const element = resolveType(b, node.element, scope);
			const size = constantValue(b, node.size, scope);
			return size === undefined ? { kind: 'stack', element } : { kind: 'stack', element, size };
		}

		case 'TupleType':
			return { kind: 'tuple', elements: node.args.map((arg) => resolveType(b, arg, scope)) };

		case 'ListType':
			return { kind: 'list', element: resolveType(b, node.element, scope) };

		default:
			return UNKNOWN;
	}
}

/** Evaluates a compile-time-known integer, for widths and stack sizes. */
export function constantValue(b: BindState, expr: ast.Expr | undefined, scope: Scope, depth = 0): number | undefined {
	if (!expr || depth > 16) {
		return undefined;
	}

	switch (expr.kind) {
		case 'IntLiteral': {
			const value = expr.value.value;
			return value >= 0n && value <= 0xffffffffn ? Number(value) : undefined;
		}
		case 'ParenExpr':
			return constantValue(b, expr.inner, scope, depth + 1);
		case 'NameExpr': {
			const symbol = lookup(scope, expr.name.text);
			if (!symbol) {
				return undefined;
			}
			if (symbol.kind === 'constant' && symbol.node.kind === 'ConstDecl') {
				return constantValue(b, (symbol.node as ast.ConstDecl).value, scope, depth + 1);
			}
			return undefined;
		}
		case 'UnaryExpr': {
			const operand = constantValue(b, expr.operand, scope, depth + 1);
			if (operand === undefined) {
				return undefined;
			}
			return expr.operator === '-' ? -operand : operand;
		}
		case 'BinaryExpr': {
			const left = constantValue(b, expr.left, scope, depth + 1);
			const right = constantValue(b, expr.right, scope, depth + 1);
			if (left === undefined || right === undefined) {
				return undefined;
			}
			switch (expr.operator) {
				case '+':
					return left + right;
				case '-':
					return left - right;
				case '*':
					return left * right;
				case '/':
					return right === 0 ? undefined : Math.trunc(left / right);
				case '<<':
					return left << right;
				case '>>':
					return left >> right;
				default:
					return undefined;
			}
		}
		default:
			return undefined;
	}
}
