import { lex, shiftTokens, type LexProblem } from '../lexer/lexer.js';
import { T, type Span, type Token } from '../lexer/token.js';
import { evaluateCondition } from './condition.js';
import { ConditionalStack } from './conditionals.js';
import {
	firstName,
	parseDefine,
	parseInclude,
	splitDirective,
	syntaxProblem,
	type DirectiveText
} from './directives.js';
import { MacroExpander } from './macros.js';
import type {
	IncludeDirective,
	MacroDef,
	PreprocProblem,
	PreprocessOptions,
	PreprocessResult,
	ReportProblem
} from './types.js';

export type * from './types.js';

/**
 * Runs the C preprocessor over one file: drops directives and inactive code,
 * expands macros, and records `#include`s. With `options.splice`, an included
 * file's tokens are spliced in at its directive (how a unit is built).
 */
export function preprocess(text: string, options: PreprocessOptions = {}): PreprocessResult {
	const base = options.base ?? 0;
	const { tokens, problems } = lex(text);
	const unitTokens = shiftTokens(tokens, base);
	return new Preprocessor(options).run(unitTokens, problems);
}

const IGNORED_DIRECTIVES: ReadonlySet<string> = new Set(['pragma', 'line', 'region', 'endregion', '']);

class Preprocessor {
	private readonly macros: Map<string, MacroDef>;
	private readonly includes: IncludeDirective[] = [];
	private readonly problems: PreprocProblem[] = [];
	private readonly output: Token[] = [];
	private readonly addProblem: ReportProblem = (problem) => {
		this.problems.push(problem);
	};
	private readonly conditionals = new ConditionalStack(this.addProblem);
	private readonly expander: MacroExpander;

	constructor(private readonly options: PreprocessOptions) {
		this.macros = options.macros ?? new Map(options.predefined ?? []);
		this.expander = new MacroExpander(this.macros, this.addProblem);
	}

	run(tokens: readonly Token[], lexProblems: readonly LexProblem[]): PreprocessResult {
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i]!;
			if (token.kind === T.EOF) {
				this.conditionals.finish(token.span.start);
				this.output.push(token);
				break;
			}
			if (token.kind === T.Directive) {
				const directive = splitDirective(token.text, token.span);
				this.handleDirective(directive);
			} else if (!this.conditionals.isActive()) {
				continue;
			} else if (this.expander.isMacro(token)) {
				i = this.expander.expandAt(tokens, i, this.output) - 1;
			} else {
				this.output.push(token);
			}
		}
		const inactiveRanges = this.conditionals.inactiveRanges;
		const syntaxProblems = this.activeSyntaxDiagnostics(lexProblems, inactiveRanges);
		return {
			tokens: this.output,
			includes: this.includes,
			macros: this.macros,
			inactiveRanges,
			problems: [...syntaxProblems, ...this.problems]
		};
	}

	/** C does not lex inactive code strictly, and notes there often hold an apostrophe. */
	private activeSyntaxDiagnostics(lexProblems: readonly LexProblem[], inactive: readonly Span[]): PreprocProblem[] {
		const isActive = (offset: number): boolean =>
			!inactive.some((range) => offset >= range.start && offset < range.end);
		return lexProblems.map((d) => syntaxProblem(d, this.options.base ?? 0)).filter((d) => isActive(d.span.start));
	}

	/** Conditionals are tracked even in inactive code; everything else only runs when active. */
	private handleDirective(directive: DirectiveText): void {
		const { name, span } = directive;
		const conditionals = this.conditionals;
		if (name === 'if') {
			return conditionals.open(span, () => this.evaluate(directive));
		}
		if (name === 'ifdef' || name === 'ifndef') {
			const macroName = firstName(directive.args) ?? '';
			const wantsDefined = name === 'ifdef';
			return conditionals.open(span, () => this.macros.has(macroName) === wantsDefined);
		}
		if (name === 'elif') {
			return conditionals.branch('elif', span, () => this.evaluate(directive));
		}
		if (name === 'else') {
			return conditionals.branch('else', span);
		}
		if (name === 'endif') {
			return conditionals.close(span);
		}
		if (conditionals.isActive()) {
			this.handleActiveDirective(directive);
		}
	}

	private handleActiveDirective(directive: DirectiveText): void {
		const { name, span } = directive;
		switch (name) {
			case 'include':
				return this.include(directive);
			case 'define': {
				const macro = parseDefine(directive, this.addProblem);
				if (typeof macro === 'string') {
					return this.report(span, macro, 'error');
				}
				this.macros.set(macro.name, macro);
				return;
			}
			case 'undef':
				this.macros.delete(firstName(directive.args) ?? '');
				return;
			case 'error':
			case 'warning': {
				const message = directive.args.trim() || `#${name}`;
				return this.report(span, message, name);
			}
			default:
				if (!IGNORED_DIRECTIVES.has(name)) {
					this.report(span, `Unknown preprocessor directive \`#${name}\`.`, 'warning');
				}
		}
	}

	private include(directive: DirectiveText): void {
		const include = parseInclude(directive, this.macros);
		if (typeof include === 'string') {
			return this.report(directive.span, include, 'error');
		}
		this.includes.push(include);
		const includedTokens = this.options.splice?.(include) ?? [];
		for (const token of includedTokens) {
			if (token.kind !== T.EOF) {
				this.output.push(token);
			}
		}
	}

	private evaluate({ args, argOffset }: DirectiveText): boolean {
		return evaluateCondition(args, argOffset, this.macros, this.addProblem);
	}

	private report(span: Span, message: string, severity: PreprocProblem['severity']): void {
		this.problems.push({ span, message, severity });
	}
}
