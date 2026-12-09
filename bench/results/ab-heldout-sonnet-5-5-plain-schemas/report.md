# ab-heldout-sonnet-5-5-plain-schemas

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; AutomationBench tool schemas plain; arms: default = pi:default, direct = pi:direct, candidate = f77f8e021c1ff1d2d915799dd149aaac96a4b79a (f77f8e021c1f)

## Candidate against default

**Primary.** R = 0.862 over 8 tasks (geomean of median candidate / median default cost), two-sided sign-flip p = 0.0234 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.685 |
| finance-4060 | 0.812 |
| operations-1263 | 0.886 |
| operations-1398 | 0.834 |
| sales-503 | 1.124 |
| support-1423 | 0.935 |
| support-1481 | 0.843 |
| support-1580 | 0.835 |

**Gate.** Candidate solved 18, default 15 over 24 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.9688 that the candidate solves fewer: PASS.

**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median candidate / median default, as R is for cost. Cost per solved run is an arm's agent cost over its solved runs.

| source | agent time ratio | turns ratio | candidate cost per solved | default cost per solved |
|---|---|---|---|---|
| all | 1.027 | 0.787 | $0.0774 | $0.1074 |

## Candidate against direct

**Primary.** R = 0.680 over 8 tasks (geomean of median candidate / median direct cost), two-sided sign-flip p = 0.0078 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.644 |
| finance-4060 | 0.823 |
| operations-1263 | 0.890 |
| operations-1398 | 0.612 |
| sales-503 | 0.749 |
| support-1423 | 0.654 |
| support-1481 | 0.655 |
| support-1580 | 0.491 |

**Gate.** Candidate solved 18, direct 17 over 24 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.8125 that the candidate solves fewer: PASS.

**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median candidate / median direct, as R is for cost. Cost per solved run is an arm's agent cost over its solved runs.

| source | agent time ratio | turns ratio | candidate cost per solved | direct cost per solved |
|---|---|---|---|---|
| all | 1.184 | 1.277 | $0.0774 | $0.1239 |
