import type { Problem } from '../../common/problem.js';
import type { Analysis } from '../analyzer.js';
import { checkHeaderValidity } from './headerValidity/index.js';
import { checkParserStates } from './parserStates.js';

export interface CheckSettings {
	readonly parserStates: boolean;
	readonly headerValidity: boolean;
}

/**
 * Checks for mistakes the compiler accepts. They need a sound tree, so they
 * only run when the unit parses without errors.
 */
export function runChecks(analysis: Analysis, settings: CheckSettings): Problem[] {
	if (analysis.parseErrors.length > 0) {
		return [];
	}
	return [...(settings.parserStates ? checkParserStates(analysis) : []), ...(settings.headerValidity ? checkHeaderValidity(analysis) : [])];
}
