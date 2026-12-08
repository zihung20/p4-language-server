import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import Mermaid from './Mermaid.vue';
import SourceTable from './SourceTable.vue';
import Layout from './Layout.vue';
import '@pagefind/component-ui/css';
import './custom.css';

export default {
	extends: DefaultTheme,
	Layout,
	enhanceApp({ app }) {
		app.component('Mermaid', Mermaid);
		app.component('SourceTable', SourceTable);
	}
} satisfies Theme;
