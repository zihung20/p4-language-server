# 010. ES modules everywhere, scripts in TypeScript

**Context.** The repo mixed `.mjs` scripts, a `.cjs` config with
`module.exports`, `.mts` docs files and CommonJS bundles, because
`package.json` had no `"type"`. Each file needed you to know which module
system it was in.

**Options.** Keep CommonJS as the default and mark ESM files `.mjs`, or set
`"type": "module"` so `.js` means ESM everywhere.

**Choice.** `"type": "module"`. Scripts in `tools/` are TypeScript, run by
Node 24 directly (`node tools/build.ts`), and type-checked by
`tools/tsconfig.json` (`erasableSyntaxOnly`, so Node can strip the types). The
two configs that their tools load themselves, `eslint.config.js` and
`.dependency-cruiser.js`, are plain ESM `.js`. The server bundle is ESM.

**Consequences.** Both bundles are ESM, with no exception. Bundled CommonJS
dependencies still call `require()` (for `fs`, and in the client for `vscode`
through `vscode-languageclient`), so `tools/build.ts` adds a banner that builds
`require` from `createRequire(import.meta.url)`; VS Code resolves `vscode` for
that `require` too. `npm run screenshots` checks the client really activates in
a downloaded VS Code. No source file uses `require` or `module.exports`. Pack
`rules.js` files are loaded with `createRequire`, which takes both kinds.
