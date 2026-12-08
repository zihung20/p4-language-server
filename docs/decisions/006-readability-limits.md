# 006: Readability limits, enforced by `npm run check`

> **Historical.** The limits themselves still hold, but the structure this note
> describes (cursor and grammar modules, `xRules` factories, the `LEGACY` list,
> `ARCHITECTURE.md`) is gone. See [008](./008-plain-functions-no-exceptions) for how the code is organised now.

**Context.** The project should stay easy to read and change, including for
someone new to it. The inherited code had 1,600-line functions.

**Choice.**

- ESLint: file ≤ 400 lines, function ≤ 60, nesting ≤ 4, ≤ 5 params, no `any`.
- dependency-cruiser: the layer order in [Dependency layers](/architecture/server/layers), no folder cycles,
  folders imported through `index.ts`.
- `tools/check-comments.ts`: no comment longer than 10 lines.
- A README per folder; this folder for decisions; CLAUDE.md for the rules.

**Done so far.** `parser.ts` (1,694 lines) became a cursor plus seven grammar
modules; `binder.ts` (1,010) became a context plus five pass modules; the `#if`
evaluator left the preprocessor; declaration rendering moved out of hover;
`FileStore` moved to its own bottom layer to break a cycle.

The grammar and bind modules are factories (`xRules(c, g)`) whose body holds
their rules; the factory itself is exempt from the function-length limit, each
rule inside is not.

**Tracked debt.** `LEGACY` in `eslint.config.js` lists inherited files that
still break a limit; their violations are warnings. The list may only shrink.
At the time of writing: `lex` (293 lines), `preprocess` (341), `completion.ts`
(697 lines), `validity.ts` (492), `ast.ts` (570, mostly type declarations), and
a few 60–120 line functions in the binder, parser, hover, outline, folding and
diagnostics.
