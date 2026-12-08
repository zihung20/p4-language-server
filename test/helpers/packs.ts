import * as path from 'node:path';
import { loadPack, type Pack } from '../../server/src/packs/index.js';
import { BUILTIN_PACK_RULES } from '../../server/src/rules/index.js';

export const BUNDLED = path.resolve('stdlib');
export const PACKS = path.resolve('packs');

export function pack(id: 'v1model' | 'tna'): Pack {
	const loaded = loadPack(path.join(PACKS, id), { builtinRules: BUILTIN_PACK_RULES, allowCode: false });
	if (typeof loaded === 'string') {
		throw new Error(loaded);
	}
	return loaded;
}

export const V1MODEL = pack('v1model');
