import type { Rule } from './rule.js';
import { conditionWidth } from './builtin/conditionWidth.js';
import { duplicateControlPlaneName } from './builtin/duplicateControlPlaneName.js';
import { ingressMetadataInEgress } from './builtin/ingressMetadataInEgress.js';

export type { Rule } from './rule.js';
export { applySeverities, runRules, type RuleSettings } from './runRules.js';
/** Rules that apply to every unit, whatever its pack. */
export const CORE_RULES: readonly Rule[] = [duplicateControlPlaneName];

/** Rules shipped with the built-in packs, keyed by pack id. */
export const BUILTIN_PACK_RULES: Readonly<Record<string, readonly Rule[]>> = {
	'v1model-bmv2': [ingressMetadataInEgress],
	'tna-tofino': [conditionWidth]
};
