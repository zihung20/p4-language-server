<script setup lang="ts">
// A table generated from the code (see data/source.data.ts); `code` names the columns shown as code.
defineProps<{ rows: Record<string, string>[]; columns: string[]; code?: string[] }>();
</script>

<template>
	<table>
		<thead>
			<tr>
				<th v-for="column in columns" :key="column">{{ column }}</th>
			</tr>
		</thead>
		<tbody>
			<tr v-for="(row, i) in rows" :key="i">
				<td v-for="column in columns" :key="column">
					<code v-if="code?.includes(column) && row[column]">{{ row[column] }}</code>
					<template v-else>{{ row[column] }}</template>
				</td>
			</tr>
		</tbody>
	</table>
</template>
