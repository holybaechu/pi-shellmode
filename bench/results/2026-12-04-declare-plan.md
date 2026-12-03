# Plan: declaring edit and write, 2026-12-04

Written before the first run.

- **Question.** Does `declare: ["edit", "write"]` make Shellmode cheaper than its default, which declares only the shell?
- **Arms.** `shellmode`, the default, and `shellmode-edit-declared`, the same with `declare: ["edit", "write"]`.
- **Tasks and models.** All 13 tasks with `--catalog full`, Claude Opus 5.5 and Claude Sonnet 5.5 at Pi's default thinking level, 5 runs per task and arm: 260 runs.
- **Analysis.** `node bench/compare.ts <dir> shellmode-edit-declared shellmode`, once per model.
- **Decision.** The docs recommend declaring `edit` and `write` only if, on both models, the cost ratio is at most 0.95 with p < 0.05 and the declared arm solves no fewer than the default minus one run. Otherwise they keep the default as the measured setup.
- **Every run counts.** Runs that stop on an API error or a setup error are rerun with `--resume`. Nothing is rerun for any other reason.
