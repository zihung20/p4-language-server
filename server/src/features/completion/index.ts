import type { CompletionItem } from 'vscode-languageserver';
import { scopeAt } from '../../frontend/index.js';
import { completionContextAt } from './context.js';
import { extractArguments, selectCaseTargets, selectCaseValues, transitionTargetItems } from './parserStates.js';
import { memberCompletions } from './members.js';
import { actionList, defaultActions, matchKinds, tableProperties } from './tables.js';
import { typeCompletions, valueCompletions } from './values.js';
import {
	controlBodyCompletions,
	parserBodyCompletions,
	statementCompletions,
	topLevelCompletions
} from './keywords.js';
import { annotations } from './annotations.js';
import { includeFileCompletions } from './includeFiles.js';
import type { Cursor } from '../cursor.js';

export interface CompletionOptions {
	/** Directories `#include` resolves against, for include-path completion. */
	readonly includePaths: readonly string[];
}

/**
 * Finds what kind of place the cursor is in, such as after `hdr.` or in a
 * `transition`, and lists only what fits there.
 */
export function computeCompletion({ analysis, tokens, offset }: Cursor, options: CompletionOptions): CompletionItem[] {
	const context = completionContextAt(analysis, tokens, offset);
	const scope = scopeAt(analysis.names.unitScope, offset);

	switch (context.kind) {
		case 'transitionTarget':
			return transitionTargetItems(analysis, context.parser, offset);
		case 'selectCaseTarget':
			return selectCaseTargets(context.parser, context.select);
		case 'selectCaseValue':
			return selectCaseValues(analysis, scope, context.select, context.existing);
		case 'selectKey':
		case 'tableKeyExpr':
			return valueCompletions(analysis, scope, { headersFirst: true });
		case 'extractArgument':
			return extractArguments(analysis, scope, context.parser);
		case 'member':
			return memberCompletions(analysis, context.object);
		case 'matchKind':
			return matchKinds(analysis, scope);
		case 'tableActionList':
			return actionList(analysis, scope, context.existing);
		case 'defaultAction':
			return defaultActions(analysis, scope, context.listed);
		case 'tableProperty':
			return tableProperties(context.present);
		case 'annotation':
			return annotations(analysis);
		case 'includePath':
			return includeFileCompletions(context.prefix, options.includePaths);
		case 'type':
			return typeCompletions(analysis, scope);
		case 'parserBody':
			return parserBodyCompletions();
		case 'controlBody':
			return controlBodyCompletions();
		case 'statement':
			return statementCompletions(analysis, scope, context.control);
		case 'topLevel':
			return topLevelCompletions();
		case 'newName':
			return [];
		default:
			return valueCompletions(analysis, scope, {});
	}
}
