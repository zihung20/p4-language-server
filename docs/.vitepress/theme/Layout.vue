<script setup lang="ts">
import DefaultTheme from 'vitepress/theme';
import Search from './Search.vue';
</script>

<template>
	<DefaultTheme.Layout>
		<template #nav-bar-content-before><Search /></template>
	</DefaultTheme.Layout>
</template>
