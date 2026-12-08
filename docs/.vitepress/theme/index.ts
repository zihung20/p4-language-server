import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import Mermaid from './Mermaid.vue';
import SourceTable from './SourceTable.vue';

export default {
	extends: DefaultTheme,
	enhanceApp({ app }) {
		app.component('Mermaid', Mermaid);
		app.component('SourceTable', SourceTable);
	}
} satisfies Theme;
