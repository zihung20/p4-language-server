import * as path from 'node:path';
import { loadPack, type Pack } from '../../server/src/targets/packs/index.js';

/** The always-on `core` pack's headers, which every program can include. */
export const CORE = path.resolve('packs/core/p4include');
export const PACKS = path.resolve('packs');

export function pack(id: 'v1model-bmv2' | 'tna-tofino'): Pack {
	const loaded = loadPack(path.join(PACKS, id), { allowCode: false });
	if (typeof loaded === 'string') {
		throw new Error(loaded);
	}
	return loaded;
}

export const V1MODEL = pack('v1model-bmv2');
