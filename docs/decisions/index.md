# Decisions

Short notes on choices someone would later ask "why?" about. One file each:
context, options, choice, consequences. Add the next number; never rewrite an
old one; write a new one that replaces it instead.

| #   | Decision                                                                                  |
| --- | ----------------------------------------------------------------------------------------- |
| 001 | [Fork Wqrld's P4 extension, refactor freely](./001-base)                                  |
| 002 | [Keep our own preprocessor instead of `cpp -E`](./002-own-preprocessor)                   |
| 003 | [Analyse units with one global offset space](./003-unit-analysis)                         |
| 004 | [Identify a symbol by file and position across units](./004-symbol-identity)              |
| 005 | [No worker thread or incremental parsing (for now)](./005-performance)                    |
| 006 | [Readability limits, enforced by `npm run check`](./006-readability-limits)               |
| 007 | [Keep the hand-written lexer and parser](./007-hand-written-parser)                       |
| 008 | [Plain functions over a state object; no exceptions](./008-plain-functions-no-exceptions) |
| 009 | [Colour P4 like the nearest C++ idea](./009-colours)                                      |
| 010 | [ES modules everywhere, scripts in TypeScript](./010-es-modules-everywhere)               |
