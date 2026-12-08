# 004: Identify a symbol by file and position across units

**Context.** A header included by three entries is bound three times, giving
three `Sym` objects. References and rename must treat them as one.

**Options.** A global symbol table keyed by qualified name; or matching by where
the declaration is written.

**Choice.** `positionKey(uri, offset in file)`. `linkSymbol` starts from the
symbol at the cursor, finds every unit that reads its file, maps the position,
and repeats until no new declarations appear. A use that resolves to different
declarations in different targets links them all.

**Consequences.** No extra index to keep up to date; it is always right for the
current text. Rename refuses declarations in library or pack files, and asks for
confirmation when the change alters a control-plane name.
