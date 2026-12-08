# packs/

The packs that ship with the extension: one folder per architecture on a
target, such as `v1model-bmv2`, plus `core` for the `core.p4` every program
includes. Each folder has a `pack.json` and the architecture's headers in
`p4include/`, copied unchanged from upstream (see the folder's `NOTICE` or
`LICENSE`). The server loads them with `server/src/targets/packs/loadPack.ts`.

More: [writing a pack](../docs/contributing/writing-a-pack.md).
