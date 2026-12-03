# Results

195 runs. Model: anthropic/claude-opus-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| default | 65/65 (100%) | 123.5k (55.2k-2.00M) | 15.1k (6.7k-168.9k) | $0.1656 ($0.0631-$1.2197) | 8 | 0 | 0 |
| codemode-only | 65/65 (100%) | 100.3k (40.7k-396.8k) | 15.3k (7.2k-59.6k) | $0.1464 ($0.0660-$0.4480) | 7 | 0 | 0 |
| shellmode | 65/65 (100%) | 70.9k (29.5k-264.0k) | 12.4k (6.3k-27.0k) | $0.1259 ($0.0654-$0.2713) | 8 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| default | 65 | 123.5k (55.2k-2.00M) | 15.1k (6.7k-168.9k) | $0.1656 ($0.0631-$1.2197) | 8 |
| codemode-only | 65 | 100.3k (40.7k-396.8k) | 15.3k (7.2k-59.6k) | $0.1464 ($0.0660-$0.4480) | 7 |
| shellmode | 65 | 70.9k (29.5k-264.0k) | 12.4k (6.3k-27.0k) | $0.1259 ($0.0654-$0.2713) | 8 |

## Per task: solved, median total tokens

| Task | default | codemode-only | shellmode |
|---|---|---|---|
| inc-dotted-preid | 5/5 · 89.6k | 5/5 · 84.7k | 5/5 · 42.3k |
| truncate | 5/5 · 113.7k | 5/5 · 80.3k | 5/5 · 62.4k |
| require-extensions | 5/5 · 75.4k | 5/5 · 57.5k | 5/5 · 40.7k |
| xrange-segments | 5/5 · 146.8k | 5/5 · 86.7k | 5/5 · 118.0k |
| ci-red | 5/5 · 476.6k | 5/5 · 118.3k | 5/5 · 80.6k |
| issue-triage | 5/5 · 131.0k | 5/5 · 123.4k | 5/5 · 93.1k |
| failing-tests (held out) | 5/5 · 72.5k | 5/5 · 65.5k | 5/5 · 57.0k |
| options-param (held out) | 5/5 · 77.2k | 5/5 · 52.6k | 5/5 · 47.0k |
| issue-thread (held out) | 5/5 · 398.6k | 5/5 · 251.2k | 5/5 · 137.5k |
| calver-coerce (held out) | 5/5 · 119.3k | 5/5 · 115.0k | 5/5 · 67.4k |
| empty-alternative (held out) | 5/5 · 899.0k | 5/5 · 142.3k | 5/5 · 110.8k |
| release-sweep (held out) | 5/5 · 109.1k | 5/5 · 92.5k | 5/5 · 62.8k |
| cli-inc-null (held out) | 5/5 · 149.7k | 5/5 · 100.3k | 5/5 · 79.0k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| default | bash 341, issues_get 162, issues_update 126, edit 53, ci_get_log 34, read 27, issues_search 26, ci_list_runs 14, pulls_get 7, write 5, pulls_list_files 1, pulls_list 1 | - |
| codemode-only | codemode 407 | bash 319, issues_get 199, issues_update 120, write 87, ci_get_log 60, issues_search 55, read 40, ci_list_runs 11, pulls_list_files 7, ci_list_workflows 5, pulls_list_reviews 2, pulls_get 1, pulls_list 1 |
| shellmode | bash 441 | issues_get 192, issues_update 125, issues_search 71, edit 47, ci_get_log 35, ci_list_runs 10, pulls_get 7, pulls_list_files 2, issues_list_labels 2, registry_list_versions 1, pulls_list 1 |
