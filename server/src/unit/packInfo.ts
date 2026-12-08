/** Hover prose for an architecture name. */
export interface CuratedDoc {
	readonly summary: string;
	readonly note?: string;
}

export interface AnnotationDoc {
	readonly name: string;
	readonly description: string;
	readonly snippet?: string;
}

/** What a unit needs from its pack: where to find includes, what to define, what to show. */
export interface PackInfo {
	readonly id: string;
	readonly includePaths: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly docs: Readonly<Record<string, CuratedDoc>>;
	readonly annotations: readonly AnnotationDoc[];
}
