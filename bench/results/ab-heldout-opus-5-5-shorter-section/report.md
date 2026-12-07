# ab-heldout-opus-5-5-shorter-section

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: baseline = ed91335c0d72594ff3abccec333a7dbc393a6a24 (ed91335c0d72), candidate = d2dd43d3f1d61b939e20a1d7a038bc9468654371 (d2dd43d3f1d6)

**Primary.** R = 1.051 over 8 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.1094 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.969 |
| finance-4060 | 1.083 |
| operations-1263 | 1.009 |
| operations-1398 | 1.240 |
| sales-503 | 1.022 |
| support-1423 | 1.050 |
| support-1481 | 1.085 |
| support-1580 | 0.973 |

**Gate.** Candidate solved 33, baseline 32 over 40 (task, rep) pairs graded in both arms; one-sided exact sign test p = 1.0000 that the candidate solves fewer: PASS.
