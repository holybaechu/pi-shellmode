# ab-heldout-sonnet-5-5-shorter-section

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = ed91335c0d72594ff3abccec333a7dbc393a6a24 (ed91335c0d72), candidate = d2dd43d3f1d61b939e20a1d7a038bc9468654371 (d2dd43d3f1d6)

**Primary.** R = 0.946 over 8 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.1641 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.804 |
| finance-4060 | 0.972 |
| operations-1263 | 0.986 |
| operations-1398 | 0.898 |
| sales-503 | 0.947 |
| support-1423 | 1.146 |
| support-1481 | 0.953 |
| support-1580 | 0.897 |

**Gate.** Candidate solved 30, baseline 30 over 40 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.6875 that the candidate solves fewer: PASS.
