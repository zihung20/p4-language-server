/** How many line breaks `text` holds. */
export function countNewlines(text: string): number {
	return text.split('\n').length - 1;
}
