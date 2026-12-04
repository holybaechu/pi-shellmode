# Results

140 runs. Model: anthropic/claude-opus-5-5. Thinking: medium. Tool catalog: full.
Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.

## All runs

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns | Aborted | Errors |
|---|---|---|---|---|---|---|---|
| shellmode | 35/35 (100%) | 75.9k (37.2k-160.0k) | 13.0k (7.4k-23.5k) | $0.1242 ($0.0704-$0.2175) | 8 | 0 | 0 |
| shellmode-deferred | 35/35 (100%) | 64.9k (27.5k-181.4k) | 12.9k (7.3k-25.2k) | $0.1272 ($0.0589-$0.2406) | 9 | 0 | 0 |
| shellmode-0.1.0-deferred | 35/35 (100%) | 82.6k (30.4k-578.7k) | 16.0k (7.8k-148.3k) | $0.1589 ($0.0725-$0.8799) | 8 | 0 | 0 |
| shellmode-0.1.0-codemode | 35/35 (100%) | 88.0k (32.1k-384.3k) | 14.8k (8.6k-53.2k) | $0.1422 ($0.0757-$0.4076) | 10 | 0 | 0 |

## Solved runs only

| Arm | Solved | Total tokens | Non-cache tokens | Cost | Turns |
|---|---|---|---|---|---|
| shellmode | 35 | 75.9k (37.2k-160.0k) | 13.0k (7.4k-23.5k) | $0.1242 ($0.0704-$0.2175) | 8 |
| shellmode-deferred | 35 | 64.9k (27.5k-181.4k) | 12.9k (7.3k-25.2k) | $0.1272 ($0.0589-$0.2406) | 9 |
| shellmode-0.1.0-deferred | 35 | 82.6k (30.4k-578.7k) | 16.0k (7.8k-148.3k) | $0.1589 ($0.0725-$0.8799) | 8 |
| shellmode-0.1.0-codemode | 35 | 88.0k (32.1k-384.3k) | 14.8k (8.6k-53.2k) | $0.1422 ($0.0757-$0.4076) | 10 |

## Per task: solved, median total tokens

| Task | shellmode | shellmode-deferred | shellmode-0.1.0-deferred | shellmode-0.1.0-codemode |
|---|---|---|---|---|
| failing-tests (held out) | 5/5 · 53.1k | 5/5 · 39.4k | 5/5 · 48.0k | 5/5 · 62.3k |
| options-param (held out) | 5/5 · 39.1k | 5/5 · 33.2k | 5/5 · 31.4k | 5/5 · 34.9k |
| issue-thread (held out) | 5/5 · 137.4k | 5/5 · 133.8k | 5/5 · 269.5k | 5/5 · 293.9k |
| calver-coerce (held out) | 5/5 · 58.8k | 5/5 · 64.1k | 5/5 · 63.9k | 5/5 · 96.5k |
| empty-alternative (held out) | 5/5 · 106.2k | 5/5 · 99.2k | 5/5 · 511.3k | 5/5 · 112.9k |
| release-sweep (held out) | 5/5 · 81.6k | 5/5 · 64.6k | 5/5 · 82.6k | 5/5 · 86.2k |
| cli-inc-null (held out) | 5/5 · 80.5k | 5/5 · 71.9k | 5/5 · 120.8k | 5/5 · 86.1k |

## Tool calls, summed over all runs

| Arm | Model calls | Nested calls |
|---|---|---|
| shellmode | bash 244 | issues_get 102, issues_search 61, issues_update 60, edit 32, ci_get_log 24, ci_list_runs 5, pulls_get 5, chat_list_users 2, pulls_list_files 2, pulls_list 2, issues_list_labels 1, pulls_list_reviews 1 |
| shellmode-deferred | bash 278 | issues_get 113, issues_search 65, issues_update 60, edit 35, ci_get_log 21, ci_list_runs 5, pulls_get 5, pulls_list_files 5, pulls_list 4, issues_list_labels 2 |
| shellmode-0.1.0-deferred | bash 194, issues_get 87, issues_update 62, tool_search 33, issues_search 24, ci_get_log 14, ci_list_runs 5, pulls_get 5, pulls_list_files 3, pulls_list 3 | edit 31, issues_get 9, issues_update 4 |
| shellmode-0.1.0-codemode | bash 184, codemode 142 | issues_get 125, issues_search 75, issues_update 63, edit 28, ci_get_log 22, pulls_list 11, pulls_get 11, ci_list_runs 9, pulls_list_files 5 |
