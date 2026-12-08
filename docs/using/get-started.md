# Get started

You need Node 24 and VS Code.

## Run it

From the repository root, install and build once:

```sh
npm install
npm run build
```

Then open the repository in VS Code and press **F5**. A second VS Code window
opens on the `examples/` folder, with the extension loaded from your working
copy. That folder holds two small projects to try it on.

To install it into your everyday VS Code instead, build a package and install
it:

```sh
npm run package
code --install-extension p4-language-extension-*.vsix
```

## Try it

In the second window, open `examples/basic/basic.p4` and try these.

1. Hover `ttl` in `hdr.ipv4.ttl`, around line 122.

   ![Hovering a header field](/screenshots/hover-field.png)

2. Inside an `apply` block, type `hdr.ipv4.` to list the header's fields.

   ![Completion of header fields](/screenshots/completion-members.png)

3. On line 82, change `TYPE_IPV4: parse_ipv4;` to `TYPE_IPV4: accept;`. The
   `parse_ipv4` state can no longer run, and the **Problems** panel says so.
   Undo the change afterwards.

   ![Problems panel with p4 warnings](/screenshots/diagnostics.png)

4. Lines 7 to 11 pick a table size with `#ifdef`. The branch that is switched
   off is dimmed.

   ![The 65536 line dimmed](/screenshots/inactive-undefined.png)

5. Hold **Ctrl** (**Cmd** on a Mac) and click `standard_metadata_t` on line 67.
   The bundled `v1model.p4` opens at its declaration.

   ![v1model.p4 open at standard_metadata_t](/screenshots/definition.png)

Then open `examples/two-targets/shared/check.p4`. Two programs use this file,
one built for `bmv2` and one for `tofino`.

6. Hover `SIZE` on line 14. The bottom left of the window says `P4: bmv2`, and
   under bmv2 `SIZE` is 128. Line 10 is dimmed, since bmv2 does not define
   `MATCH_HW_TYPE`.

   ![SIZE is 128 under bmv2](/screenshots/two-targets-bmv2.png)

7. Click `P4: bmv2` and pick `tofino`.

   ![Choosing a target](/screenshots/select-target.png)

8. Hover `SIZE` again. It is now 64, and line 10 is bright, since
   `examples/two-targets/p4project.json` sets `MATCH_HW_TYPE` for tofino.

   ![SIZE is 64 under tofino](/screenshots/two-targets-tofino.png)
