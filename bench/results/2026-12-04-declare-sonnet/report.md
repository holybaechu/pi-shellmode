# Results

130 runs. Model: anthropic/claude-sonnet-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| shellmode | 64/65 (98%) | 41.8k (18.8k-154.1k) | 7.6k (3.6k-18.5k) | $0.0368 ($0.0201-$0.0859) | 6 | 0 | 0 |
| shellmode-edit-declared | 63/65 (97%) | 47.0k (17.4k-218.7k) | 8.7k (3.3k-50.8k) | $0.0409 ($0.0174-$0.1559) | 6 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| shellmode | 64 | 41.8k (18.8k-154.1k) | 7.6k (3.6k-18.5k) | $0.0366 ($0.0201-$0.0859) | 6 |
| shellmode-edit-declared | 63 | 46.4k (17.4k-218.7k) | 8.6k (3.3k-50.8k) | $0.0394 ($0.0174-$0.1559) | 6 |

## Per task: solved, median total tokens

| Task | shellmode | shellmode-edit-declared |
|---|---|---|
| inc-dotted-preid | 5/5 · 26.2k | 5/5 · 28.7k |
| truncate | 5/5 · 35.3k | 5/5 · 29.0k |
| require-extensions | 5/5 · 28.3k | 5/5 · 32.3k |
| xrange-segments | 5/5 · 27.4k | 5/5 · 31.1k |
| ci-red | 5/5 · 86.3k | 5/5 · 163.2k |
| issue-triage | 4/5 · 61.6k | 3/5 · 55.0k |
| failing-tests (held out) | 5/5 · 67.8k | 5/5 · 63.2k |
| options-param (held out) | 5/5 · 27.8k | 5/5 · 34.9k |
| issue-thread (held out) | 5/5 · 112.7k | 5/5 · 147.9k |
| calver-coerce (held out) | 5/5 · 57.2k | 5/5 · 62.0k |
| empty-alternative (held out) | 5/5 · 61.1k | 5/5 · 67.5k |
| release-sweep (held out) | 5/5 · 40.8k | 5/5 · 47.0k |
| cli-inc-null (held out) | 5/5 · 33.6k | 5/5 · 45.2k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| shellmode | bash 346, bash_placeholder 1 | issues_get 150, issues_update 124, ci_get_log 34, issues_search 25, ci_list_runs 11, pulls_get 7, pulls_list_files 2, edit 1, pulls_list 1 |
| shellmode-edit-declared | bash 360, issues_search 9, issues_update 3, edit 2, issues_list_labels 2, ci_list_runs 1, pulls_get 1, ci_get_log 1, issues_get 1 | issues_get 152, issues_update 120, ci_get_log 32, issues_search 18, ci_list_runs 9, pulls_get 6, pulls_list_files 2, pulls_list 1, chat_search_messages 1 |
