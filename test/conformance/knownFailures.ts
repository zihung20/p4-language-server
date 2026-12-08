// The shape of test/conformance/known-failures.json, which the conformance run writes and the docs read.

export const TIERS = ['parse', 'resolve', 'reject'] as const;
export type Tier = (typeof TIERS)[number];

export interface TierResult {
	/** Programs checked. */
	readonly total: number;
	readonly failures: readonly string[];
}

export type KnownFailures = Readonly<Record<Tier, TierResult>>;
