<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useData } from 'vitepress';
import { renderMermaid } from './renderMermaid';

const props = defineProps<{ code: string }>();
const svg = ref('');
const error = ref('');
const { isDark } = useData();

async function render(): Promise<void> {
	try {
		svg.value = await renderMermaid(decodeURIComponent(props.code), isDark.value);
		error.value = '';
	} catch (e) {
		error.value = String(e);
	}
}

onMounted(render);
watch(isDark, render);
</script>

<template>
	<pre v-if="error" class="mermaid-error">{{ error }}</pre>
	<div v-else class="mermaid-diagram" v-html="svg" />
</template>

<style scoped>
.mermaid-diagram {
	display: flex;
	justify-content: center;
	margin: 16px 0;
}
.mermaid-error {
	color: var(--vp-c-danger-1);
	white-space: pre-wrap;
}
</style>
