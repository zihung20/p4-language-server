import type { Analysis, Analyzer } from '../../server/src/analysis/analyzer.js';
import type { PackInfo } from '../../server/src/unit/index.js';

/** Analyses `text` as a standalone file at `uri`, as if it were open in the editor. */
export function analyzeText(analyzer: Analyzer, uri: string, text: string, pack?: PackInfo): Analysis {
	analyzer.files.setOverlay(uri, text);
	return analyzer.analyzeSpec({ entryUri: uri, defines: {}, ...(pack ? { pack } : {}) });
}
