# ab-dev-sonnet-5-5-shellmode-command

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = 57cd4619f06e22964a2cbb1eedf8125942adbade (57cd4619f06e), candidate = 9ca16143ccdc84f50dec28efd47563f730a56c43 (9ca16143ccdc)

**Primary.** R = 0.752 over 6 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.0312 (exact).

| task | ratio |
|---|---|
| finance-4012 | 0.720 |
| marketing-1049 | 0.859 |
| marketing-1096 | 0.876 |
| operations-1273 | 0.776 |
| sales-528 | 0.568 |
| support-1438 | 0.754 |

**Gate.** Candidate solved 23, baseline 22 over 30 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.8125 that the candidate solves fewer: PASS.
