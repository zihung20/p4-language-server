// tsc cannot read .vue or .css files; VitePress compiles them, so typed stubs are enough here.
declare module '*.vue' {
	import type { DefineComponent } from 'vue';
	const component: DefineComponent;
	export default component;
}
declare module '*.css';
declare module '@pagefind/component-ui/css';
