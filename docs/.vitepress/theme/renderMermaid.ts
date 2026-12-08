let renders = 0;

/** Draws a Mermaid diagram to SVG. Mermaid is large, so it loads on first use. */
export async function renderMermaid(code: string, dark: boolean): Promise<string> {
	const { default: mermaid } = await import('mermaid');
	mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default' });
	// Mermaid needs a fresh, selector-safe element id per render.
	return (await mermaid.render(`mermaid-${renders++}`, code)).svg;
}
