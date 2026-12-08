# 005: No worker thread or incremental parsing (for now)

**Context.** The plan considered a worker thread and a segment cache for big
projects.

**Measurement.** `npm run bench`, 60 files / 20,820 lines:
cold analysis 102 ms; keystroke to diagnostics median 67 ms, max 102 ms.
Budget is 300 ms.

**Choice.** Neither is built. Units are re-analysed whole and cached until a
file in them changes.

**Revisit when** the benchmark's max passes 300 ms on a real project.
