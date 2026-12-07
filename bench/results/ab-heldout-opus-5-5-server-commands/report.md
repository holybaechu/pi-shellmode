# ab-heldout-opus-5-5-server-commands

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: baseline = 5f0e7307b71e404b00581ebc3d698cbea1db0b1b (5f0e7307b71e), candidate = a6d7b3678698c50f03cc218ac054caac732d84b4 (a6d7b3678698)

**Primary.** R = 0.964 over 8 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.0781 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.991 |
| finance-4060 | 0.937 |
| operations-1263 | 0.970 |
| operations-1398 | 1.027 |
| sales-503 | 0.980 |
| support-1423 | 0.882 |
| support-1481 | 0.924 |
| support-1580 | 1.006 |

**Gate.** Candidate solved 32, baseline 32 over 40 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.6875 that the candidate solves fewer: PASS.
