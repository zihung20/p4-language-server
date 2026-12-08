import { readFileSync } from 'node:fs';

interface DeclaredSetting {
	readonly default?: unknown;
}

interface Configuration {
	readonly properties: Record<string, DeclaredSetting>;
}

interface Manifest {
	readonly contributes: { readonly configuration: Configuration };
}

/** Every setting `package.json` declares, as `{ 'p4.key': default }`. */
export function declaredDefaults(): Record<string, unknown> {
	const manifest: Manifest = JSON.parse(readFileSync('package.json', 'utf8'));
	return Object.fromEntries(
		Object.entries(manifest.contributes.configuration.properties).map(([key, setting]) => [key, setting.default])
	);
}
