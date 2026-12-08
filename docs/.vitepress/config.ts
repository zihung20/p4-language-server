import { defineConfig, type MarkdownRenderer } from 'vitepress';

// ```mermaid blocks become <Mermaid> components (theme/Mermaid.vue), drawn in the browser.
function renderMermaid(md: MarkdownRenderer): void {
	const fence = md.renderer.rules.fence!;
	md.renderer.rules.fence = (tokens, idx, options, env, self) => {
		const token = tokens[idx]!;
		if (token.info.trim() !== 'mermaid') {
			return fence(tokens, idx, options, env, self);
		}
		return `<Mermaid code="${encodeURIComponent(token.content)}" />`;
	};
}

export default defineConfig({
	title: 'P4 Language Server',
	description: 'A P4-16 language server for VS Code: how to use it and how it is built',
	srcExclude: ['**/README.md'],
	cleanUrls: true,
	head: [['link', { rel: 'icon', href: '/icon.svg' }]],
	markdown: { config: renderMermaid },
	themeConfig: {
		logo: '/icon.svg',
		nav: [
			{ text: 'Basics', link: '/basics/language-server' },
			{ text: 'Architecture', link: '/architecture/' },
			{ text: 'Using it', link: '/using/features' },
			{ text: 'Contributing', link: '/contributing/getting-started' }
		],
		sidebar: [
			{
				text: '1. Basics',
				items: [
					{ text: 'What a language server is', link: '/basics/language-server' },
					{ text: 'P4 words', link: '/basics/p4-words' }
				]
			},
			{
				text: '2. Architecture',
				items: [
					{ text: 'The big picture', link: '/architecture/' },
					{ text: 'The client', link: '/architecture/client' },
					{
						text: 'The server',
						link: '/architecture/server',
						collapsed: false,
						items: [
							{ text: 'Life of a request', link: '/architecture/server/request-lifecycle' },
							{ text: 'Units and source maps', link: '/architecture/server/units' },
							{ text: 'The analysis pipeline', link: '/architecture/server/pipeline' },
							{ text: 'Lexer, preprocessor, parser', link: '/architecture/server/parser' },
							{ text: 'Binder and symbols', link: '/architecture/server/binder' },
							{ text: 'Projects and targets', link: '/architecture/server/projects' },
							{ text: 'Packs and rules', link: '/architecture/server/packs-and-rules' },
							{ text: 'Dependency layers', link: '/architecture/server/layers' }
						]
					}
				]
			},
			{
				text: 'Using it',
				items: [
					{ text: 'What you get', link: '/using/features' },
					{ text: 'Targets and p4project.json', link: '/using/targets' },
					{ text: 'Settings', link: '/using/settings' },
					{ text: 'Where every error comes from', link: '/using/diagnostics' },
					{ text: 'Changelog', link: '/changelog' }
				]
			},
			{
				text: 'Contributing',
				items: [
					{ text: 'Run and debug', link: '/contributing/getting-started' },
					{ text: 'Where to change things', link: '/contributing/code-map' },
					{ text: 'Testing', link: '/contributing/testing' },
					{ text: 'Performance', link: '/contributing/performance' },
					{ text: 'Writing a pack', link: '/contributing/writing-a-pack' },
					{ text: 'Decisions', link: '/decisions/' }
				]
			}
		],
		search: { provider: 'local' },
		outline: 'deep'
	}
});
