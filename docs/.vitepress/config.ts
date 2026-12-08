import { join } from 'node:path';
import { defineConfig, type MarkdownRenderer } from 'vitepress';
import { serveLastSearchIndex, writeSearchIndex } from './searchIndex.ts';

// ```mermaid blocks become <Mermaid> components (theme/Mermaid.vue), drawn in the browser.
function mermaidFenceAsComponent(md: MarkdownRenderer): void {
	const fence = md.renderer.rules.fence!;
	md.renderer.rules.fence = (tokens, idx, options, env, self) => {
		const token = tokens[idx]!;
		if (token.info.trim() !== 'mermaid') {
			return fence(tokens, idx, options, env, self);
		}
		return `<Mermaid code="${encodeURIComponent(token.content)}" />`;
	};
}

// GitHub Pages serves the site from a subfolder named after the repository.
const base = process.env.DOCS_BASE ?? '/';

export default defineConfig({
	base,
	title: 'P4 Language Server',
	description: 'A P4-16 language server for VS Code: how to use it and how it is built',
	srcExclude: ['**/README.md'],
	cleanUrls: true,
	head: [['link', { rel: 'icon', href: `${base}icon.svg` }]],
	markdown: { config: mermaidFenceAsComponent },
	vue: { template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('pagefind-') } } },
	vite: { plugins: [serveLastSearchIndex(join(import.meta.dirname, 'dist'))] },
	buildEnd: writeSearchIndex,
	themeConfig: {
		logo: '/icon.svg',
		nav: [
			{ text: 'Using it', link: '/using/get-started' },
			{ text: 'Basics', link: '/basics/language-server' },
			{ text: 'Architecture', link: '/architecture/' },
			{ text: 'Contributing', link: '/contributing/getting-started' }
		],
		sidebar: [
			{
				text: '1. Using it',
				items: [
					{ text: 'Get started', link: '/using/get-started' },
					{ text: 'Features', link: '/using/features' },
					{ text: 'Configuration', link: '/using/configuration' },
					{ text: 'Problems', link: '/using/diagnostics' },
					{ text: 'Speed and limits', link: '/using/limits' },
					{ text: 'Project status', link: '/using/status' },
					{ text: 'Changelog', link: '/changelog' }
				]
			},
			{
				text: '2. Basics',
				items: [
					{ text: 'Language servers', link: '/basics/language-server' },
					{ text: 'P4 words', link: '/basics/p4-words' }
				]
			},
			{
				text: '3. Architecture',
				items: [
					{ text: 'Overview', link: '/architecture/' },
					{ text: 'Language files', link: '/architecture/language' },
					{ text: 'Client', link: '/architecture/client' },
					{ text: 'Custom messages', link: '/architecture/messages' },
					{
						text: 'Server',
						link: '/architecture/server',
						collapsed: false,
						items: [
							{ text: 'LSP component', link: '/architecture/server/lsp' },
							{ text: 'Targets component', link: '/architecture/server/targets' },
							{
								text: 'Front-end component',
								link: '/architecture/server/frontend',
								items: [
									{ text: 'Syntax', link: '/architecture/server/frontend/syntax' },
									{ text: 'Semantics', link: '/architecture/server/frontend/semantics' }
								]
							},
							{ text: 'Features component', link: '/architecture/server/features' }
						]
					},
					{ text: 'A session, start to end', link: '/architecture/lifecycle' }
				]
			},
			{
				text: '4. Contributing',
				items: [
					{ text: 'Getting started', link: '/contributing/getting-started' },
					{ text: 'Testing', link: '/contributing/testing' },
					{ text: 'Performance', link: '/contributing/performance' },
					{ text: 'Writing a pack', link: '/contributing/writing-a-pack' },
					{ text: 'Decisions', link: '/decisions/' }
				]
			}
		],
		outline: 'deep'
	}
});
