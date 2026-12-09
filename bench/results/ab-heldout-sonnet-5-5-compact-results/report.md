# ab-heldout-sonnet-5-5-compact-results

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; AutomationBench tool schemas plain; arms: baseline = f77f8e021c1ff1d2d915799dd149aaac96a4b79a (f77f8e021c1f), candidate = 1f64b8da162b80259a5e00150a5c6922c6363e9a (1f64b8da162b)

**Primary.** R = 0.860 over 8 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.0078 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.862 |
| finance-4060 | 0.843 |
| operations-1263 | 0.806 |
| operations-1398 | 0.943 |
| sales-503 | 0.909 |
| support-1423 | 0.734 |
| support-1481 | 0.843 |
| support-1580 | 0.966 |

**Gate.** Candidate solved 31, baseline 32 over 40 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.5000 that the candidate solves fewer: PASS.

**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median candidate / median baseline, as R is for cost. Cost per solved run is an arm's agent cost over its solved runs.

| source | agent time ratio | turns ratio | candidate cost per solved | baseline cost per solved |
|---|---|---|---|---|
| all | 0.966 | 0.972 | $0.0644 | $0.0700 |
