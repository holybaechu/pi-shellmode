# ab-heldout-sonnet-5-5-server-commands

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = 5f0e7307b71e404b00581ebc3d698cbea1db0b1b (5f0e7307b71e), candidate = a6d7b3678698c50f03cc218ac054caac732d84b4 (a6d7b3678698)

**Primary.** R = 0.955 over 8 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.1172 (exact).

| task | ratio |
|---|---|
| finance-4035 | 1.050 |
| finance-4060 | 0.866 |
| operations-1263 | 1.051 |
| operations-1398 | 0.989 |
| sales-503 | 0.984 |
| support-1423 | 0.912 |
| support-1481 | 0.915 |
| support-1580 | 0.888 |

**Gate.** Candidate solved 30, baseline 32 over 40 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.3438 that the candidate solves fewer: PASS.
