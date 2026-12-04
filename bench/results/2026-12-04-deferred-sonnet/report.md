# Results

140 runs. Model: anthropic/claude-sonnet-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| shellmode | 35/35 (100%) | 43.8k (26.6k-148.2k) | 7.7k (5.2k-21.4k) | $0.0383 ($0.0238-$0.0915) | 6 | 0 | 0 |
| shellmode-deferred | 35/35 (100%) | 40.3k (13.6k-145.5k) | 8.7k (4.7k-22.1k) | $0.0419 ($0.0180-$0.0932) | 7 | 0 | 0 |
| shellmode-0.1.0-deferred | 35/35 (100%) | 54.9k (19.9k-451.9k) | 11.0k (5.3k-60.7k) | $0.0504 ($0.0224-$0.2134) | 7 | 0 | 0 |
| shellmode-0.1.0-codemode | 34/35 (97%) | 51.8k (22.5k-307.1k) | 10.2k (5.7k-38.8k) | $0.0463 ($0.0242-$0.1530) | 7 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| shellmode | 35 | 43.8k (26.6k-148.2k) | 7.7k (5.2k-21.4k) | $0.0383 ($0.0238-$0.0915) | 6 |
| shellmode-deferred | 35 | 40.3k (13.6k-145.5k) | 8.7k (4.7k-22.1k) | $0.0419 ($0.0180-$0.0932) | 7 |
| shellmode-0.1.0-deferred | 35 | 54.9k (19.9k-451.9k) | 11.0k (5.3k-60.7k) | $0.0504 ($0.0224-$0.2134) | 7 |
| shellmode-0.1.0-codemode | 34 | 53.7k (22.5k-307.1k) | 10.4k (5.7k-38.8k) | $0.0466 ($0.0242-$0.1530) | 7 |

## Per task: solved, median total tokens

| Task | shellmode | shellmode-deferred | shellmode-0.1.0-deferred | shellmode-0.1.0-codemode |
|---|---|---|---|---|
| failing-tests (held out) | 5/5 · 36.4k | 5/5 · 36.0k | 5/5 · 48.1k | 5/5 · 55.6k |
| options-param (held out) | 5/5 · 27.4k | 5/5 · 20.5k | 5/5 · 27.6k | 5/5 · 27.4k |
| issue-thread (held out) | 5/5 · 118.2k | 5/5 · 119.0k | 5/5 · 267.7k | 5/5 · 267.1k |
| calver-coerce (held out) | 5/5 · 50.4k | 5/5 · 40.4k | 5/5 · 65.9k | 5/5 · 63.5k |
| empty-alternative (held out) | 5/5 · 51.0k | 5/5 · 75.1k | 5/5 · 300.9k | 5/5 · 89.7k |
| release-sweep (held out) | 5/5 · 43.8k | 5/5 · 38.0k | 5/5 · 48.8k | 4/5 · 44.5k |
| cli-inc-null (held out) | 5/5 · 38.3k | 5/5 · 36.9k | 5/5 · 48.8k | 5/5 · 43.6k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| shellmode | bash 195 | issues_get 82, issues_update 63, issues_search 16, ci_get_log 9, ci_list_runs 5, pulls_get 5, edit 1, pulls_list_files 1 |
| shellmode-deferred | bash 228 | issues_get 94, issues_update 61, ci_get_log 25, issues_search 11, ci_list_runs 5, pulls_get 5, edit 3, pulls_list_files 2, pulls_list 2 |
| shellmode-0.1.0-deferred | bash 168, issues_get 88, issues_update 64, tool_search 35, issues_search 12, ci_get_log 6, ci_list_runs 5, pulls_get 5, pulls_list_files 5 | edit 3 |
| shellmode-0.1.0-codemode | bash 163, codemode 125 | issues_get 104, issues_update 59, issues_search 19, ci_get_log 15, ci_list_runs 8, pulls_get 6, edit 5, pulls_list 3 |
