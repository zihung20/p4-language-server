# test/

`unit/` mirrors `server/src/`: a test for `server/src/X/Y.ts` goes in
`unit/X/`. `e2e/` talks LSP to the built server, `conformance/` runs the parser
over p4c's test programs, and `bench/` times the server as programs grow. Shared setup is in
`helpers/`, small test programs in `fixtures/<name>/`.

More: [testing](../docs/contributing/testing.md).
