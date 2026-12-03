# Results

130 runs. Model: anthropic/claude-opus-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| shellmode | 65/65 (100%) | 69.0k (22.1k-253.9k) | 13.0k (6.3k-35.7k) | $0.1276 ($0.0672-$0.3374) | 8 | 0 | 0 |
| shellmode-edit-declared | 65/65 (100%) | 76.6k (31.8k-187.4k) | 12.6k (7.4k-27.0k) | $0.1220 ($0.0641-$0.2435) | 8 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| shellmode | 65 | 69.0k (22.1k-253.9k) | 13.0k (6.3k-35.7k) | $0.1276 ($0.0672-$0.3374) | 8 |
| shellmode-edit-declared | 65 | 76.6k (31.8k-187.4k) | 12.6k (7.4k-27.0k) | $0.1220 ($0.0641-$0.2435) | 8 |

## Per task: solved, median total tokens

| Task | shellmode | shellmode-edit-declared |
|---|---|---|
| inc-dotted-preid | 5/5 · 30.3k | 5/5 · 49.0k |
| truncate | 5/5 · 60.9k | 5/5 · 74.1k |
| require-extensions | 5/5 · 36.9k | 5/5 · 54.0k |
| xrange-segments | 5/5 · 113.7k | 5/5 · 81.9k |
| ci-red | 5/5 · 109.4k | 5/5 · 98.0k |
| issue-triage | 5/5 · 92.7k | 5/5 · 92.3k |
| failing-tests (held out) | 5/5 · 49.9k | 5/5 · 63.0k |
| options-param (held out) | 5/5 · 44.4k | 5/5 · 42.0k |
| issue-thread (held out) | 5/5 · 174.8k | 5/5 · 162.8k |
| calver-coerce (held out) | 5/5 · 68.3k | 5/5 · 125.3k |
| empty-alternative (held out) | 5/5 · 94.0k | 5/5 · 86.8k |
| release-sweep (held out) | 5/5 · 69.5k | 5/5 · 68.3k |
| cli-inc-null (held out) | 5/5 · 79.9k | 5/5 · 83.9k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| shellmode | bash 437 | issues_get 208, issues_update 120, issues_search 71, edit 48, ci_get_log 44, ci_list_runs 10, pulls_get 6, pulls_list_files 2, write 1 |
| shellmode-edit-declared | bash 441, edit 37 | issues_get 194, issues_update 124, issues_search 56, ci_get_log 31, ci_list_runs 10, pulls_get 5, edit 2, chat_list_users 1, chat_search_messages 1, pulls_list 1 |
