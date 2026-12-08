import type * as ast from '../../syntax/ast/ast.js';
import { UNKNOWN, lookup, type Scope, type Type } from './model.js';
import type { Binder } from './binder.js';
import { resolveExpr } from './resolveExpressions.js';

export function resolveType(binder: Binder, node: ast.TypeNode | undefined, scope: Scope): Type {
	if (!node) {
		return UNKNOWN;
	}

	switch (node.kind) {
		case 'BaseType':
			return resolveBaseType(binder, node, scope);

		case 'TypeName': {
			const symbol = binder.resolveName(scope, node.name);
			binder.reference(node.name, symbol, 'type');
			if (!symbol) {
				binder.unresolved(node.name, 'type', 'unknown-type');
				return UNKNOWN;
			}
			return { kind: 'named', symbol };
		}

		case 'SpecializedType': {
			const base = resolveType(binder, node.base, scope);
			const args = node.args.map((arg) => resolveType(binder, arg, scope));
			return base.kind === 'named' ? { kind: 'named', symbol: base.symbol, args } : base;
		}

		case 'HeaderStackType': {
			const element = resolveType(binder, node.element, scope);
			const size = constantValue(node.size, scope);
			return size === undefined ? { kind: 'stack', element } : { kind: 'stack', element, size };
		}

		case 'TupleType':
			return { kind: 'tuple', elements: node.args.map((arg) => resolveType(binder, arg, scope)) };

		case 'ListType':
			return { kind: 'list', element: resolveType(binder, node.element, scope) };

		default:
			return UNKNOWN;
	}
}

const FIXED_BASE_TYPES: Partial<Record<ast.BaseTypeName, Type>> = {
	bool: { kind: 'bool' },
	error: { kind: 'error' },
	match_kind: { kind: 'matchKind' },
	string: { kind: 'string' },
	void: { kind: 'void' }
};

function resolveBaseType(binder: Binder, node: ast.BaseTypeNode, scope: Scope): Type {
	const fixed = FIXED_BASE_TYPES[node.name];
	if (fixed) {
		return fixed;
	}
	// Resolve the width expression as well as evaluating it, so that a
	// width written as a constant name (`bit<WIDTH>`) is navigable and
	// gets renamed along with every other use.
	if (node.size) {
		resolveExpr(binder, node.size, scope);
	}
	const width = constantValue(node.size, scope);
	switch (node.name) {
		case 'bit':
			return width === undefined ? { kind: 'bit' } : { kind: 'bit', width };
		case 'int':
			return width === undefined ? { kind: 'int' } : { kind: 'int', width };
		case 'varbit':
			return width === undefined ? { kind: 'varbit' } : { kind: 'varbit', width };
		default:
			return UNKNOWN;
	}
}

/** How deep `constantValue` follows names and operators, so a constant defined in terms of itself stops. */
const MAX_CONSTANT_DEPTH = 16;

/** Widths and stack sizes are plain numbers; a larger constant is never one of them. */
const MAX_CONSTANT_VALUE = 0xffff_ffffn;

/** Evaluates a compile-time-known integer, for widths and stack sizes. */
export function constantValue(expr: ast.Expr | undefined, scope: Scope, depth = 0): number | undefined {
	if (!expr || depth > MAX_CONSTANT_DEPTH) {
		return undefined;
	}

	switch (expr.kind) {
		case 'IntLiteral': {
			const value = expr.value.value;
			return value >= 0n && value <= MAX_CONSTANT_VALUE ? Number(value) : undefined;
		}
		case 'ParenExpr':
			return constantValue(expr.inner, scope, depth + 1);
		case 'NameExpr': {
			const symbol = lookup(scope, expr.name.text);
			if (!symbol) {
				return undefined;
			}
			if (symbol.kind === 'constant' && symbol.node.kind === 'ConstDecl') {
				return constantValue(symbol.node.value, scope, depth + 1);
			}
			return undefined;
		}
		case 'UnaryExpr':
			return unaryValue(expr.operator, constantValue(expr.operand, scope, depth + 1));
		case 'BinaryExpr':
			return binaryValue(
				expr.operator,
				constantValue(expr.left, scope, depth + 1),
				constantValue(expr.right, scope, depth + 1)
			);
		default:
			return undefined;
	}
}

function unaryValue(operator: ast.UnaryExpr['operator'], operand: number | undefined): number | undefined {
	// `~` and `!` depend on a width the value does not carry here.
	if (operand === undefined || operator === '~' || operator === '!') {
		return undefined;
	}
	return operator === '-' ? -operand : operand;
}

function binaryValue(
	operator: ast.BinaryOperator,
	left: number | undefined,
	right: number | undefined
): number | undefined {
	if (left === undefined || right === undefined) {
		return undefined;
	}
	switch (operator) {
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
