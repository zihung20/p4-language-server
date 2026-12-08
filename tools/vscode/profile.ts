// A throwaway VS Code profile under .vscode-test/, so a scripted run never
// sees the developer's own settings or extensions.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

/** Settings that keep a fresh VS Code from prompting, updating or phoning home while a script drives it. */
const QUIET_SETTINGS = {
	'security.workspace.trust.enabled': false,
	'telemetry.telemetryLevel': 'off',
	'update.mode': 'none',
	'extensions.autoCheckUpdates': false,
	'chat.disableAIFeatures': true
};

/** Empties `scratch`, writes the user settings there, and returns the launch arguments that use it. */
export function freshProfile(scratch: string, settings: Record<string, unknown>): string[] {
	rmSync(scratch, { recursive: true, force: true });
	mkdirSync(path.join(scratch, 'user/User'), { recursive: true });
	writeFileSync(
		path.join(scratch, 'user/User/settings.json'),
		JSON.stringify({ ...QUIET_SETTINGS, ...settings }, null, '\t')
	);
	return [
		`--user-data-dir=${path.join(scratch, 'user')}`,
		`--extensions-dir=${path.join(scratch, 'extensions')}`,
		'--disable-workspace-trust'
	];
}
