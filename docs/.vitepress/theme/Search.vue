<script setup lang="ts">
import { withBase } from 'vitepress';
import { onMounted, ref } from 'vue';

const ready = ref(false);

// The components define custom elements, which exist only in the browser, not during the build's server render.
onMounted(async () => {
	await import('@pagefind/component-ui');
	ready.value = true;
});
</script>

<template>
	<div v-if="ready" class="search">
		<pagefind-config :bundle-path="withBase('/pagefind/')" :base-url="withBase('/')" />
		<pagefind-modal-trigger placeholder="Search docs" />
		<pagefind-modal />
	</div>
</template>

<style scoped>
.search {
	display: flex;
	align-items: center;
	padding-left: 16px;
}
</style>
