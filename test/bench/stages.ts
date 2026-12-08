// The server's own work after a keystroke, stage by stage, timed inside this process.
import * as path from 'node:path';
import { runChecks } from '../../server/src/frontend/semantics/checks/index.js';
import { CORE_RULES, runRules } from '../../server/src/frontend/semantics/checks/rules/index.js';
import { pathToUri } from '../../server/src/files/index.js';
import { bindNames } from '../../server/src/frontend/semantics/index.js';
import { parseUnit } from '../../server/src/frontend/syntax/index.js';
import { buildUnit } from '../../server/src/frontend/syntax/unit/index.js';
import { sessionAt } from '../helpers/session.js';
import { median } from './median.js';
import type { Stage } from './results.js';
import type { Workspace } from './workload.js';

const RUNS = 7;

export function measureStages(workspace: Workspace): Stage[] {
	const uri = pathToUri(path.join(workspace.folder, workspace.file));
	const session = sessionAt(workspace.folder);
	const analysis = session.analysisFor(uri);
	const { unit } = analysis;
	const { rules: packRules } = session.projects.contextOf(uri);
	const rules = [...CORE_RULES, ...packRules];
	return [
		stage('lex and preprocess', () => buildUnit(unit.spec, session.files)),
		stage('parse', () => parseUnit(unit)),
		stage('bind names and types', () => bindNames(analysis)),
		stage('checks', () => runChecks(analysis)),
		stage('rules', () => runRules(analysis, rules, { settings: {}, onError: () => undefined }))
	];
}

/** The median time of `run`. */
function stage(name: string, run: () => unknown): Stage {
	const samples = Array.from({ length: RUNS }, () => {
		const start = performance.now();
		run();
		return performance.now() - start;
	});
	return { name, ms: Number(median(samples).toFixed(1)) };
}
