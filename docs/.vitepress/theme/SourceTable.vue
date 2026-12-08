<script setup lang="ts">
import type { Row } from '../data/source.data.ts';

// A table generated from the code (see data/source.data.ts); `code` names the columns shown as code.
defineProps<{ rows: Row[]; columns: string[]; code?: string[] }>();

/** Splits text on backticks, so `name` in a description shows as code; odd parts are code. */
const parts = (text: string): string[] => text.split('`');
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
					<template v-else>
						<template v-for="(part, j) in parts(row[column])" :key="j">
							<code v-if="j % 2 === 1">{{ part }}</code>
							<template v-else>{{ part }}</template>
						</template>
					</template>
				</td>
			</tr>
		</tbody>
	</table>
</template>
