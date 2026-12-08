# Working on this repo

Start with the design docs (`npm run docs:dev`, or `docs/architecture/server.md`), then the `README.md` of the
folder you are changing.

## Before you finish

Run `npm run check` (types, lint, dependency direction, comment length, tests).
It must pass. If you changed the parser or binder, also run
`npm run test:conformance`; it must not get worse than
`test/conformance/known-failures.json`.

## Structure

- Refactor freely. If a structure is in the way, change it; keep behaviour the
  same and let the tests prove it.
- One idea per file. A file over 400 lines, a function over 60, nesting over 4,
  or more than 5 parameters is a lint error, with no exceptions. Split the code
  instead of disabling the rule.
- Respect the dependency direction in `docs/architecture/server/layers.md`. Do not silence
  `npm run lint:deps`; move the shared code down a layer instead.
- A feature never imports another feature.
- Prefer a well-known library over writing our own (jsonc-parser, picomatch,
  vscode-uri are already in use). Note the choice in `docs/decisions/` if it
  matters.

## Comments

- Say _why_, not _what_. If a comment explains what the code does, rename or
  split the code instead.
- No comment longer than 10 lines (`npm run lint:comments`). Longer design
  notes go in the folder's README or `docs/decisions/`.
- No commented-out code. No change logs in comments.

## Tests

- Every bug fix gets a test that failed before the fix.
- A test for `server/src/X/Y.ts` goes in `test/unit/X/`. Fixtures go in
  `test/fixtures/<name>/`; keep them minimal.
- Never read files outside the repository from `npm test`.

## Decisions

A change that someone would later ask "why is it like this?" gets a short note in
`docs/decisions/NNN-title.md`: context, options, choice, consequences.

## Git

Commit only when asked. Subject line only.
