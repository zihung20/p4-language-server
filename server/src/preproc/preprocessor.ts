import { lex } from '../lexer/lexer.js';
import { T, type Span, type Token } from '../lexer/token.js';
import { evaluateCondition } from './condition.js';
import { ConditionalStack } from './conditionals.js';
import { firstName, parseDefine, parseInclude, splitDirective, type DirectiveText } from './directives.js';
import { MacroExpander } from './macros.js';
import type { IncludeDirective, MacroDef, PreprocDiagnostic, PreprocessOptions, PreprocessResult } from './types.js';

export type * from './types.js';

/**
 * Runs the C preprocessor over one file: drops directives and inactive code,
 * expands macros, and records `#include`s. With `options.splice`, an included
 * file's tokens are spliced in at its directive (how a unit is built).
 */
export function preprocess(text: string, options: PreprocessOptions = {}): PreprocessResult {
	return new Preprocessor(options).run(shiftTokens(lex(text).tokens, options.base ?? 0));
}

const IGNORED_DIRECTIVES: ReadonlySet<string> = new Set(['pragma', 'line', 'region', 'endregion', '']);

class Preprocessor {
	private readonly macros: Map<string, MacroDef>;
	private readonly includes: IncludeDirective[] = [];
	private readonly diagnostics: PreprocDiagnostic[] = [];
	private readonly output: Token[] = [];
	private readonly conditionals = new ConditionalStack((d) => this.diagnostics.push(d));
	private readonly expander: MacroExpander;

	constructor(private readonly options: PreprocessOptions) {
		this.macros = options.macros ?? new Map(options.predefined ?? []);
		this.expander = new MacroExpander(this.macros, (d) => this.diagnostics.push(d));
	}

	run(tokens: readonly Token[]): PreprocessResult {
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i]!;
			if (token.kind === T.EOF) {
				this.conditionals.finish(token.span.start);
				this.output.push(token);
				break;
			}
			if (token.kind === T.Directive) {
				this.directive(splitDirective(token.text, token.span));
			} else if (!this.conditionals.isActive()) {
				continue;
			} else if (this.expander.isMacro(token)) {
				i = this.expander.expandAt(tokens, i, this.output) - 1;
			} else {
				this.output.push(token);
			}
		}
		const { output: tokensOut, includes, macros, diagnostics } = this;
		return { tokens: tokensOut, includes, macros, inactiveRanges: this.conditionals.inactiveRanges, diagnostics };
	}

	/** Conditionals are tracked even in inactive code; everything else only runs when active. */
	private directive(d: DirectiveText): void {
		const ifs = this.conditionals;
		if (d.name === 'if') {
			return ifs.open(d.span, () => this.evaluate(d));
		}
		if (d.name === 'ifdef' || d.name === 'ifndef') {
			return ifs.open(d.span, () => this.macros.has(firstName(d.args) ?? '') === (d.name === 'ifdef'));
		}
		if (d.name === 'elif') {
			return ifs.branch('elif', d.span, () => this.evaluate(d));
		}
		if (d.name === 'else') {
			return ifs.branch('else', d.span);
		}
		if (d.name === 'endif') {
			return ifs.close(d.span);
		}
		if (ifs.isActive()) {
			this.activeDirective(d);
		}
	}

	private activeDirective(d: DirectiveText): void {
		switch (d.name) {
			case 'include':
				return this.include(d);
			case 'define': {
				const macro = parseDefine(d);
				if (typeof macro === 'string') {
					return this.report(d.span, macro, 'error');
				}
				this.macros.set(macro.name, macro);
				return;
			}
			case 'undef':
				this.macros.delete(firstName(d.args) ?? '');
				return;
			case 'error':
			case 'warning':
				return this.report(d.span, d.args.trim() || `#${d.name}`, d.name);
			default:
				if (!IGNORED_DIRECTIVES.has(d.name)) {
					this.report(d.span, `Unknown preprocessor directive \`#${d.name}\`.`, 'warning');
				}
		}
	}

	private include(d: DirectiveText): void {
		const directive = parseInclude(d, this.macros);
		if (typeof directive === 'string') {
			return this.report(d.span, directive, 'error');
		}
		this.includes.push(directive);
		for (const token of this.options.splice?.(directive) ?? []) {
			if (token.kind !== T.EOF) {
				this.output.push(token);
			}
		}
	}

	private evaluate({ args, argOffset }: DirectiveText): boolean {
		return evaluateCondition(args, argOffset, this.macros, (d) => this.diagnostics.push(d));
	}

	private report(span: Span, message: string, severity: PreprocDiagnostic['severity']): void {
		this.diagnostics.push({ span, message, severity });
	}
}

function shiftSpan(span: Span, base: number): Span {
	return { start: span.start + base, end: span.end + base };
}

/** Moves lexed tokens to `base` in a unit's offset space. */
export function shiftTokens(tokens: readonly Token[], base: number): readonly Token[] {
	if (base === 0) {
		return tokens;
	}
	return tokens.map((t) => ({
		...t,
		span: shiftSpan(t.span, base),
		leading: t.leading.map((tr) => ({ ...tr, span: shiftSpan(tr.span, base) }))
	}));
}
