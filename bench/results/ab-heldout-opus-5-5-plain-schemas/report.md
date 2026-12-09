# ab-heldout-opus-5-5-plain-schemas

ab on claude-opus-5-5; judge claude-sonnet-5-5; AutomationBench tool schemas plain; arms: default = pi:default, direct = pi:direct, candidate = f77f8e021c1ff1d2d915799dd149aaac96a4b79a (f77f8e021c1f)

## Candidate against default

**Primary.** R = 0.817 over 8 tasks (geomean of median candidate / median default cost), two-sided sign-flip p = 0.0234 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.894 |
| finance-4060 | 1.100 |
| operations-1263 | 0.467 |
| operations-1398 | 0.855 |
| sales-503 | 0.750 |
| support-1423 | 0.945 |
| support-1481 | 0.837 |
| support-1580 | 0.851 |

**Gate.** Candidate solved 21, default 18 over 24 (task, rep) pairs graded in both arms; one-sided exact sign test p = 1.0000 that the candidate solves fewer: PASS.

**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median candidate / median default, as R is for cost. Cost per solved run is an arm's agent cost over its solved runs.

| source | agent time ratio | turns ratio | candidate cost per solved | default cost per solved |
|---|---|---|---|---|
| all | 1.120 | 0.961 | $0.1558 | $0.2241 |

## Candidate against direct

**Primary.** R = 0.750 over 8 tasks (geomean of median candidate / median direct cost), two-sided sign-flip p = 0.0078 (exact).

| task | ratio |
|---|---|
| finance-4035 | 0.843 |
| finance-4060 | 0.973 |
| operations-1263 | 0.731 |
| operations-1398 | 0.883 |
| sales-503 | 0.704 |
| support-1423 | 0.679 |
| support-1481 | 0.676 |
| support-1580 | 0.586 |

**Gate.** Candidate solved 21, direct 20 over 24 (task, rep) pairs graded in both arms; one-sided exact sign test p = 1.0000 that the candidate solves fewer: PASS.

**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median candidate / median direct, as R is for cost. Cost per solved run is an arm's agent cost over its solved runs.

| source | agent time ratio | turns ratio | candidate cost per solved | direct cost per solved |
|---|---|---|---|---|
| all | 1.090 | 1.301 | $0.1558 | $0.2284 |
