import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';

// VS Code reads these with a lenient parser, so a bad escape loads silently but shows as an error in the editor.
/** The part of `language-configuration.json` the comment test reads. */
interface LanguageConfiguration {
	readonly comments: { readonly lineComment: unknown };
}

describe('language files', () => {
	for (const file of ['language/language-configuration.json', 'language/p4.tmLanguage.json']) {
		it(`${file} is valid JSON`, () => {
			const errors: ParseError[] = [];
			parse(readFileSync(file, 'utf8'), errors);
			assert.deepEqual(
				errors.map((e) => printParseErrorCode(e.error)),
				[]
			);
		});
	}

	it("gives lineComment in the object form that VS Code's schema expects", () => {
		// VS Code still reads the old string form, but marks it in the editor as "Expected object".
		const config: LanguageConfiguration = parse(readFileSync('language/language-configuration.json', 'utf8'));
		assert.deepEqual(config.comments.lineComment, { comment: '//' });
	});
});
