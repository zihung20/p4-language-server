import { T, type Token } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS } from './constants.js';
import { parseExpression } from './parseExpressions.js';
import type { TokenCursor } from './tokenCursor.js';

export function parseAnnotations(p: TokenCursor): ast.Annotation[] {
	const annotations: ast.Annotation[] = [];
	while (p.at(T.At)) {
		annotations.push(parseAnnotation(p));
	}
	return annotations;
}

function parseAnnotation(p: TokenCursor): ast.Annotation {
	const start = p.here();
	p.expect(T.At);
	const name = parseName(p);
	const content = parseAnnotationContent(p);
	return { kind: 'Annotation', span: p.span(start), name, ...content };
}

type AnnotationContent = Pick<ast.Annotation, 'body' | 'args' | 'structured'>;

/** What follows `@name`: nothing, `(...)`, or the structured `[...]` form. */
function parseAnnotationContent(p: TokenCursor): AnnotationContent {
	if (p.at(T.LBracket)) {
		const body = readBalanced(p, T.LBracket, T.RBracket);
		return { body, args: [], structured: true };
	}
	if (!p.at(T.LParen)) {
		return { body: [], args: [], structured: false };
	}
	// Annotation bodies are only loosely constrained by the grammar, so try
	// to read an expression list and fall back to raw tokens.
	const args = p.speculate(() => {
		p.expect(T.LParen);
		const list = p.commaList(T.RParen, () => parseExpression(p));
		return p.eat(T.RParen) ? list : undefined;
	});
	if (args) {
		return { body: [], args, structured: false };
	}
	const body = readBalanced(p, T.LParen, T.RParen);
	return { body, args: [], structured: false };
}

/** Consumes a balanced bracketed run, returning the tokens inside it. */
function readBalanced(p: TokenCursor, open: T, close: T): Token[] {
	const inner: Token[] = [];
	if (!p.eat(open)) {
		return inner;
	}
	let depth = 1;
	while (!p.atEnd()) {
		if (p.at(open)) {
			depth++;
		} else if (p.at(close)) {
			depth--;
			if (depth === 0) {
				p.advance();
				return inner;
			}
		}
		inner.push(p.advance());
	}
	p.error('Unterminated annotation body.');
	return inner;
}

export function parseName(p: TokenCursor): ast.Name {
	const start = p.here();
	const dotPrefix = p.eat(T.Dot) !== undefined;

	if (NAME_TOKENS.has(p.peek().kind)) {
		const token = p.advance();
		return {
			kind: 'Name',
			span: p.span(start),
			text: token.text,
			dotPrefix,
			missing: false
		};
	}

	p.error(`Expected a name, found \`${p.describe(p.peek())}\`.`);
	// A zero-width synthetic name keeps the tree shape intact so that
	// completion still has a node to anchor to at the cursor.
	const cursorAt = p.peek().span.start;
	return {
		kind: 'Name',
		span: { start: cursorAt, end: cursorAt },
		text: '',
		dotPrefix,
		missing: true
	};
}
