# Results

195 runs. Model: anthropic/claude-sonnet-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| default | 64/65 (98%) | 74.4k (33.4k-962.4k) | 9.4k (4.3k-147.5k) | $0.0506 ($0.0227-$0.4925) | 6 | 0 | 0 |
| codemode-only | 61/65 (94%) | 89.4k (28.6k-432.6k) | 11.7k (3.2k-68.9k) | $0.0596 ($0.0168-$0.2414) | 7 | 0 | 0 |
| shellmode | 61/65 (94%) | 43.6k (19.9k-146.0k) | 8.3k (4.2k-18.4k) | $0.0389 ($0.0203-$0.0930) | 6 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| default | 64 | 73.0k (33.4k-962.4k) | 9.3k (4.3k-147.5k) | $0.0503 ($0.0227-$0.4925) | 6 |
| codemode-only | 61 | 96.5k (28.6k-432.6k) | 12.0k (4.1k-68.9k) | $0.0607 ($0.0231-$0.2414) | 7 |
| shellmode | 61 | 43.1k (19.9k-146.0k) | 8.3k (4.2k-17.6k) | $0.0387 ($0.0203-$0.0897) | 6 |

## Per task: solved, median total tokens

| Task | default | codemode-only | shellmode |
|---|---|---|---|
| inc-dotted-preid | 5/5 · 44.1k | 5/5 · 74.0k | 5/5 · 26.1k |
| truncate | 5/5 · 56.2k | 5/5 · 89.4k | 5/5 · 41.3k |
| require-extensions | 5/5 · 48.8k | 5/5 · 29.5k | 5/5 · 28.3k |
| xrange-segments | 5/5 · 48.5k | 5/5 · 67.6k | 5/5 · 30.3k |
| ci-red | 5/5 · 429.2k | 2/5 · 40.2k | 4/5 · 100.9k |
| issue-triage | 4/5 · 106.5k | 4/5 · 97.5k | 2/5 · 51.0k |
| failing-tests (held out) | 5/5 · 116.4k | 5/5 · 101.3k | 5/5 · 58.8k |
| options-param (held out) | 5/5 · 53.3k | 5/5 · 38.8k | 5/5 · 27.5k |
| issue-thread (held out) | 5/5 · 385.4k | 5/5 · 304.6k | 5/5 · 118.6k |
| calver-coerce (held out) | 5/5 · 95.5k | 5/5 · 126.0k | 5/5 · 44.9k |
| empty-alternative (held out) | 5/5 · 133.4k | 5/5 · 100.1k | 5/5 · 64.5k |
| release-sweep (held out) | 5/5 · 69.5k | 5/5 · 99.2k | 5/5 · 42.4k |
| cli-inc-null (held out) | 5/5 · 71.7k | 5/5 · 98.5k | 5/5 · 43.6k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| default | bash 277, issues_get 157, issues_update 124, issues_search 22, read 21, edit 20, ci_get_log 15, ci_list_runs 12, pulls_get 6, chat_search_messages 2, pulls_list_files 1, pulls_list 1 | - |
| codemode-only | codemode 410, bash 2, bash_placeholder 1 | bash 280, issues_get 203, issues_update 120, write 67, read 31, ci_get_log 27, issues_search 25, ci_list_workflows 10, pulls_list_files 5, ci_list_artifacts 4, ci_list_runs 4, chat_list_channels 2, errors_list_releases 2, ci_list_caches 1 |
| shellmode | bash 361 | issues_get 148, issues_update 127, ci_get_log 47, issues_search 25, ci_list_runs 10, pulls_get 7, pulls_list_files 3, edit 3, chat_search_messages 1 |
