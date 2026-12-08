import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { createIndex, close } from 'pagefind';
import type { Plugin } from 'vite';
import type { SiteConfig } from 'vitepress';

const indexFolder = 'pagefind';

// Only the article is indexed, so the sidebar and nav, which are on every page, do not match every query.
export async function writeSearchIndex(site: SiteConfig): Promise<void> {
	const { index } = await createIndex({ rootSelector: '.vp-doc', forceLanguage: 'en' });
	if (!index) {
		throw new Error('Pagefind could not start');
	}
	await index.addDirectory({ path: site.outDir });
	await index.writeFiles({ outputPath: join(site.outDir, indexFolder) });
	await close();
}

const contentTypes: Record<string, string> = {
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.wasm': 'application/wasm'
};

// `vitepress dev` renders no HTML to index, so search in dev uses the index of the last `docs:build`.
export function serveLastSearchIndex(outDir: string): Plugin {
	const folder = join(outDir, indexFolder);
	return {
		name: 'serve-last-search-index',
		apply: 'serve',
		configureServer(server) {
			if (!existsSync(folder)) {
				server.config.logger.warn('Search is empty until you run `npm run docs:build` once.');
			}
			server.middlewares.use(`/${indexFolder}/`, (req, res, next) => {
				const file = normalize(join(folder, (req.url ?? '').split('?')[0]!));
				if (!file.startsWith(folder) || !existsSync(file)) {
					return next();
				}
				res.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream');
				res.end(readFileSync(file));
			});
		}
	};
}
