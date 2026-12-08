<script setup>
import { data as bench } from '../.vitepress/data/bench.data.ts';
</script>

# Performance

The wait for errors grows with the length of the program. The number of projects
in the folder affects only startup.

## Setup

Measured on {{ bench.date }}, on an {{ bench.cpu }} with {{ bench.memory }} of
memory. Each time is the median of several runs.

- **Startup** lasts from starting the server to the first errors.
- **Edit** lasts from the last key of a statement, typed at normal speed, to the
  errors of the finished statement. It includes a 150 ms pause for the next
  keystroke.

## Results

### Lines of code

One generated program, counting every file it includes:

<SourceTable :rows="bench.programs" :columns="['lines', 'startup', 'edit']" />

### Multiple projects

A folder of copies of `examples/basic`, with one being edited:

<SourceTable :rows="bench.projects" :columns="['projects', 'startup', 'edit']" />

### Time per stage

Each edit makes the server analyse the whole program again. The stages of that, in
a program of {{ bench.budgetLines }}:

<SourceTable :rows="bench.stages" :columns="['stage', 'time', 'share', 'code']" />

## Optimizations

- The pause after a keystroke saves analysing the program on every key.
- Completion skips that pause.
- Hover and most other requests reuse the last analysis until a file of the
  program changes.

In a large program, the server falls behind while you type. It answers completion
and shows errors for half-typed text before it reaches the finished statement,
analysing the whole program each time. Skipping that outdated work is the first
thing to improve.

Incremental parsing and a worker thread could make large programs faster. Real
programs are too small to need either yet.

## Running the benchmark

```sh
npm run bench
```

It takes several minutes, and the computer must stay awake. It saves the times to
`test/bench/results.json`, where `git diff` shows what your change made faster or
slower. Commit the file if the times moved.

The run fails if an edit takes longer than {{ bench.budgetMs }} ms in a program of
{{ bench.budgetLines }}.

To find the slow function, record a profile and open the `.cpuprofile` in Chrome
DevTools:

```sh
node --import tsx --cpu-prof test/bench/bench.ts --stages
```
