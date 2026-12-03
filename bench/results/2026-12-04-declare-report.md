# Declaring edit and write, 2026-12-04

Does `declare: ["edit", "write"]` make Shellmode cheaper than its default, which declares only the shell? The [plan](2026-12-04-declare-plan.md) was written before the first run. Every run is in [2026-12-04-declare-opus](2026-12-04-declare-opus/report.md) and [2026-12-04-declare-sonnet](2026-12-04-declare-sonnet/report.md).

## Result

No. It cost the same as the default on both models, so the docs keep the default.

| Model | Cost, declared over default | p | Tokens, declared over default | Solved: declared, default |
|---|---:|---:|---:|---|
| Opus 5.5 | 1.01 | 0.71 | 1.10 | 65, 65 of 65 |
| Sonnet 5.5 | 1.03 | 0.43 | 1.14 | 63, 64 of 65 |

The plan's bar was a cost ratio of 0.95 or less with p < 0.05 on both models. The ratios are computed as in the [2026-12-03 benchmark](2026-12-03-report.md).

## Notes

- Opus edited either way: 48 `tool edit` calls with the default, and 37 direct `edit` calls when it was declared. Sonnet made 1 or 2 `edit` calls in 65 runs either way, and edited through the shell.
- Declaring the two tools used 10% and 14% more tokens, but cost the same.
- Sonnet's 3 failures were all in `issue-triage`, 2 declared and 1 default. In the 2026-12-03 benchmark the default failed that task 3 times in 5.
- The setup matched the 2026-12-03 benchmark: Windows 11 with Git Bash, 40 tools, 5 runs per task, 3 runs at a time per model. No run hit an API error.
