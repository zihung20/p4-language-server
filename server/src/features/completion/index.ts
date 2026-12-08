import type { CompletionItem } from 'vscode-languageserver';
import { scopeAt } from '../../analysis/model.js';
import { completionContextAt } from './context.js';
import { extractArguments, selectCaseTargets, selectCaseValues, selectKeys, transitionTargets } from './parserStates.js';
import { memberCompletions } from './members.js';
import { actionList, defaultActions, matchKinds, tableProperties } from './tables.js';
import { typeCompletions, valueCompletions } from './values.js';
import {
	annotations,
	controlBodyCompletions,
	includeFileCompletions,
	parserBodyCompletions,
	statementCompletions,
	topLevelCompletions
} from './keywords.js';
import type { Cursor } from '../cursor.js';

export interface CompletionOptions {
	/** Directories `#include` resolves against, for include-path completion. */
	readonly includePaths: readonly string[];
}

export function computeCompletion({ analysis, tokens, offset }: Cursor, options: CompletionOptions): CompletionItem[] {
	const context = completionContextAt(analysis, tokens, offset);
	const scope = scopeAt(analysis.bound.unitScope, offset);

	switch (context.kind) {
		case 'transitionTarget':
			return transitionTargets(analysis, context.parser, offset);
		case 'selectCaseTarget':
			return selectCaseTargets(context.parser, context.select);
		case 'selectCaseValue':
			return selectCaseValues(analysis, scope, context.select, context.existing);
		case 'selectKey':
			return selectKeys(scope);
		case 'extractArgument':
			return extractArguments(scope, context.parser);
		case 'member':
			return memberCompletions(analysis, context.object);
		case 'matchKind':
			return matchKinds(scope);
		case 'tableKeyExpr':
			return valueCompletions(scope, { headersFirst: true });
		case 'tableActionList':
			return actionList(scope, context.existing);
		case 'defaultAction':
			return defaultActions(scope, context.listed);
		case 'tableProperty':
			return tableProperties(context.present);
		case 'annotation':
			return annotations(analysis);
		case 'includePath':
			return includeFileCompletions(context.prefix, options.includePaths);
		case 'type':
			return typeCompletions(scope);
		case 'parserBody':
			return parserBodyCompletions();
		case 'controlBody':
			return controlBodyCompletions();
		case 'statement':
			return statementCompletions(scope, context.control);
		case 'topLevel':
			return topLevelCompletions();
		default:
			return valueCompletions(scope, {});
	}
}
