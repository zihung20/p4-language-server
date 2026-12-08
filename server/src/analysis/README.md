# analysis/

Everything known about a unit after parsing: `analyzer.ts` runs parse, bind and
checks into an `Analysis`; `bind/` resolves names and types; `checks/` holds the
always-on flow checks; `model.ts` is the `Sym`/`Scope`/`Type` vocabulary.

More: [binder](../../../docs/architecture/server/binder.md).
