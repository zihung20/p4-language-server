---
name: writing-docs
description: Use when writing or revising anything in docs/ or a folder README.md in this repo. House style for developer documentation: audience, page shape, banned phrasing patterns, and a self-review pass.
---

# Writing docs for this repo

## Reader

A developer who will change the code. Explain background (LSP, P4) in a few
plain sentences with a link, then move on; no deep dive, and no need to
explain everything.

User-facing material (what a label means, how to pick a target) goes in
`docs/using/`. Pages there hold only what someone using the extension
needs: what it does, how to set it up, what an error means and what to do
about it. Source paths, scripts, tests and how the docs are generated belong
in `docs/contributing/` or `docs/architecture/`, even when they explain the
same thing.

Get started is a quick look: how to run it, then numbered steps to try, each
one line with its screenshot. Explanation of a feature (behaviour, settings,
edge cases) goes in Features, never in Get started.

Show what the text describes. If a sentence says "hover it" or "pick another
target", the page shows that hover or that list in a screenshot, taken by
`tools/media/screenshots.ts` from `examples/`. Anything the docs tell a user to
set (a setting, a `p4project.json` key) exists in `examples/` so they can try
it. Organise `docs/using/` by what a user does, not by how the code is split:
settings and `p4project.json` are one Configuration page.

Every setting or `p4project.json` key a user page tells someone to change
comes with a JSON sample that sets it, headed by a comment naming the file
(`// p4project.json`). A sample shows a value that changes something,
never the default. Each sample appears once; later mentions link to it.

## Page shape

1. Open with a plain paragraph: what this part is and what it owns, in two or
   three short sentences. No label in front of it. The diagram and the sections
   carry the rest; a caption under a diagram is as short.
2. One diagram or table for the mental model.
3. How it works, including when things happen: start-up, open, edit, save,
   close, many files, crash. The non-obvious behaviour is the point of the page.
4. Files: the files to read, first one first. Only the files someone changing
   this part opens; leave out tests and files the page already shows in full.

No `Next:` link at the end: VitePress already shows previous and next pages
from the sidebar.

A page describes its own part, from that part's side. What another part does
gets at most a clause and a link: the client page says "the client sends these
once", not when the server reads them; which features the server offers is on
the server page. Before handing over, check every sentence whose subject is
another part, and move it to that part's page. The exception is a contract
both sides share, such as a custom message, where showing both halves is the
point.

An overview page (the big picture, a section's first page) is a guide: what
each part does in a sentence or two, a diagram, and a link to its page. It
shows only its own level: four components, not their subfolders, which their
own pages draw. One diagram per idea; when two diagrams would have the same
boxes and arrows, keep one and say what else it shows. Pages that are peers
(the parts an overview links to) get titles of the same form, such as "LSP
component" and "Targets component", and appear in the same order in
the sidebar, the table and the diagram.

Every design choice a page states comes with its reason on that page,
ideally as a concrete case ("while you type `hdr.ipv4.` the program is
broken, yet completion must list its fields"). A link to a decision note is
for the options weighed, never a substitute for the reason. Put the reason
next to the claim, where the reader first meets it, never in a later section
that states the claim again. Details
live on the part's own page, so a reader reads only the part they need. A
sequence over time (a session, a save, a request) gets a diagram; do not
summarise it in prose on another page, link to the section that draws it.

Every claim is checked against the code it comes from before the page is
done. Name code in the text only where the reader needs that name to follow
the explanation (`Session`, `Cursor`, a message such as `p4/fileStatus`);
say what happens in plain words and leave where it lives to the Files table.
A page that names a file or function in every sentence, or gives tables and
diagrams a code column, reads as an index, not an explanation. When the page
describes an entry point, show its few lines. If checking a claim, or trying
the feature, turns up a bug, fix the bug (with a test that failed before) and document the fixed
behaviour. Note the fix in `docs/changelog.md`.

## Examples

A concrete example is often the fastest way to show what a sentence means.
Add one where a paragraph is abstract or could be read two ways, such as a
rule for choosing between options. Prefer one small example carried through
the page (one project, one file, one hover) over a new example for each
point. Leave plain facts without one; an example on every paragraph is noise.

When a reader's question shows a gap, first look for the sentence that should
have answered it and sharpen that. Add a sentence only if nothing covers it,
and keep it short: the page must stay fast to read.

## Code samples

A sequence of steps (a request passing through parts, a save) is a numbered
list, one step per line in plain words, numbered like the diagram it follows.
Then show the code where those steps run, so a reader sees the same steps in
it; the code carries the function names. Embed real code with
`<<< @/../path#region` and a `// #region name` marker; a pasted copy goes
stale.

One code block per file. When a sample spans files (a message declared,
sent and answered), give each file its own block, introduced by a short line
saying what that part does and where: `The client sends it, in
client/src/statusBar.ts:`. Three files in one block read as one file.

## Level of detail

A page explains a part so a developer understands it, not so they could
rewrite it. Test every sentence, table cell and parenthesis: name the question
a developer about to change this part would ask that it answers. If there is
none, or only the code can make it useful anyway, cut it.

Keep:

- what the part is, its pieces and how they connect;
- when each piece runs (start-up, open, edit, save, crash);
- where to make a common change.

A design decision the whole part rests on may stay, such as "the server reads
the unit, not the file".

The goal is a balance, not the fewest words. For each fact about behaviour,
ask whether a developer would be surprised or misled without it: a result they
can see in the editor ("a Show tab gets colours but no errors"), or a moment
that changes what runs ("trusting the workspace reloads the window"). Keep
such a fact as one sentence, where the reader meets the thing, and leave the
mechanism behind it to the code. A fact that only explains how a piece is
built (where it stores a value, why it uses one VS Code API over another)
goes in a comment next to the code. A list of such facts is a sign of too
much; one sentence in the right place is usually right.

Cut:

- plumbing: which object owns or disposes what, internal state, private
  helpers, protocol steps a plain verb covers (`shutdown` and `exit` are
  "stops the server");
- constants and limits a user never notices: a debug port, a retry count, an
  opacity value. A delay the user can feel, such as the pause before errors
  appear, may stay;
- how a single feature is built (see above);
- edge cases of edge cases (zero or one item, an empty list on close).
- exhaustive lists of what a library, protocol or config offers. Name the few
  a reader meets, in one sentence, and say where the full list is.
- a tool's input shown as the explanation, such as the dependency-cruiser
  `LAYERS` array. Draw the structure it encodes instead.
- on an architecture page, which tool checks a rule (`npm run lint`,
  dependency-cruiser) and where its config lives. The reader is there to
  understand the design; tooling goes in `docs/contributing/`.
- on an architecture page, lists of rules for contributors ("never import
  X", "import only through index.ts", "move the code down instead of
  silencing the check"). Explain the structure; the rules live in `.claude/CLAUDE.md`
  and the lint config.

One plain verb beats the mechanism: "stops the server", "dims the code". The
code holds the rest, and the Files table says where.

## Diagrams

A diagram must make its point to someone who looks at it for five seconds.
Before drawing, write that point as one sentence, such as "standard features
pass straight through the library; our code is three side paths". Then:

- Draw the mechanism the sentence is about, not an inventory of files. Leave
  out every box the point does not need.
- Make the point visible in the shape: the path that matters is thick (`==>`),
  a part that is skipped is visibly skipped, two options sit side by side.
- Label every arrow with what moves or happens (`p4/fileStatus`, "draws",
  "on save"). An unlabelled arrow says nothing.
- Lay it out so no line crosses another. Mermaid places boxes in the direction
  the arrows point, so write every edge in the reading direction
  (left to right in `flowchart LR`); a backwards edge scrambles the layout.
  Order columns so every arrow can point forward, and put the source of each
  arrow on its left.
- Draw every edge that exists for what the diagram claims. A reader takes a
  missing arrow as "never": if `lsp/` imports `frontend/` directly, draw that
  arrow instead of a sentence like "a folder may import anything further down".
- Never draw what does not happen (a dotted "never" line). State a limit in
  the sentence above the diagram.
- Keep it short. Prefer top to bottom with a few rows, as the other diagrams
  on the page do; write the order inside a box in its label
  (`connection/ → session/`) instead of nesting subgraphs.
- Keep labels to a few words; explanation goes in the sentence under the
  diagram, which states the point.
- Use a sequence diagram for messages in time order, a flowchart for
  structure, and a table when there are no arrows.
- Look at it rendered (`npm run docs:dev`) before handing it over. A diagram
  is done when lines do not cross and the point is the first thing you see.

## Banned patterns

These read as machine-written. Rewrite the sentence instead.

| Pattern                                                                                                                                                        | Instead                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Labels like `**In short:**`, `**TL;DR:**`                                                                                                                      | just write the paragraph                                                                                                                                 |
| `X, not Y` / `X, but not Y` / `not just X`                                                                                                                     | state X; say "not" only for a real limit                                                                                                                 |
| `term: explanation` in prose or table cells                                                                                                                    | a full sentence, or `term, which …`                                                                                                                      |
| habitual `because` / `so` / `which is why`                                                                                                                     | keep a reason only when it is non-obvious                                                                                                                |
| deep dives into background tech                                                                                                                                | a few sentences and a link                                                                                                                               |
| cute or dramatic lines ("zooms into", "surprise")                                                                                                              | say the fact                                                                                                                                             |
| a sentence that only points at a file (`See X.json`, `The code is in Y.ts`) where the reader needs its content                                                 | show the few lines that matter in a code block; file paths go once, in the Files table                                                                   |
| saying what a part does not hold or does not do (`Templates are not here; they are in …`)                                                                      | describe what is there; put the other thing on the page about it                                                                                         |
| sentences that justify the design to no one (`That is why P4 gets sensible colours…`)                                                                          | state the mechanism once, plainly, and stop                                                                                                              |
| counts that go stale: `four files and about 260 lines`, `12 checks`                                                                                            | leave them out, or generate them from the code                                                                                                           |
| implementation detail that does not help understand the part                                                                                                   | see Level of detail                                                                                                                                      |
| vague summary verbs: `X does the LSP work`, `handles the rest`, `takes care of Y`                                                                              | say what X is, then what it does in concrete verbs: `starts the server, tells it when a file opens`                                                      |
| the same phrase in nearby paragraphs (`no code of ours` three times on one screen)                                                                             | say it once, where it matters most                                                                                                                       |
| `The …` titles (`## The parser`, `# The server`) and paragraphs or sentences that open with `The` again and again                                              | drop the article from titles and class names (`## Parser`, `` `Session` gets… ``); open with the verb, the example or `you`                              |
| em dashes as glue                                                                                                                                              | a comma or a new sentence                                                                                                                                |
| slogans: `X asks, Y answers`, `A does this; B does that`, bold one-line headlines                                                                              | plain sentences saying what happens, in order                                                                                                            |
| long paragraphs (more than about 5 lines or 60 words, or two ideas in one)                                                                                     | split at the idea boundary; one idea per paragraph                                                                                                       |
| openers that describe the page or warm up: `This page lists…`, `Most folders need no…`, `When it needs help, there are…`                                       | start with the fact the reader came for, in as few words as possible: `Targets are detected automatically. To set things yourself, there are two files:` |
| stacked wh-clauses and wh-titles: `says what X, how Y and where Z`, `# What you get`, `## How it works`, `## Where it lives`, table headers Who / What / Where | name the thing: `# Features`, `## Files`, headers Part / Action / Code; one wh-word in a sentence is fine                                                |
| counting titles and intros: `## Two words from P4`, `## Three kinds of problem`, `## The two big features`, `uses four words of our own`                       | name the things: `## Architecture and target`, `## Problem kinds`, `## Completion and hover`                                                             |

Colons are fine before a code block, in code, and in command names such as
**P4: Select Target**.

## Before finishing

Before handing the docs over, reread every page you touched from the top, as a
reviewer would. Check that the structure still fits (two pages on one topic,
a section in the wrong page, the same text twice), that every claim matches
the code and every picture, and that `npm run check`, `npm run test:e2e` and
the docs build pass. Fix what you find; do not hand over half-finished work.
Look at the rendered pages in a browser too (`npm run docs:dev`): a table
that runs off the page or a squeezed column only shows there.

Review the draft like a hostile reviewer, line by line:

- grep the pages for `, not `, `not just`, `because`, `, so `, `—`,
  `\w: ` in prose and the words what, how, where and who, and justify or
  rewrite each hit;
- every sentence must say something a developer could not guess;
- apply the Level of detail test to every sentence, table cell and
  parenthesis; detail piles up in tables, so check those cell by cell;
- reread each paragraph and explain it in your own words, as if to someone new
  to the project. If you can't, or it could mean two things, or it uses a vague
  phrase ("a few things", "use extra messages", "cannot disagree") without a
  concrete example, it is unclear. Rewrite it with the concrete case: what
  happens, which file, what goes wrong otherwise;
- read the page as someone who has read only the pages before it in the
  sidebar (`docs/.vitepress/config.ts`). Every term must be explained on this
  page or an earlier one. A term that is only explained on a later page means
  the structure is wrong. Move the explanation earlier, or describe the idea
  in plain words without the term. A link forward ("details in X") is fine;
  needing that later page to understand this one is not;
- run `npx prettier --write` on the pages, `npm run lint`, and
  `npx vitepress build docs` (no dead links).
