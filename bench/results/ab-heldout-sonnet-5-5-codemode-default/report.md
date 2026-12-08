# ab-heldout-sonnet-5-5-codemode-default

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: codemode = pi:codemode, default = pi:default, candidate = c55632d8f5a21f0eee204cf3ad2bd2e9e379454a (c55632d8f5a2)

## Candidate against codemode

**Primary.** R = 0.950 over 24 tasks (geomean of median candidate / median codemode cost), two-sided sign-flip p = 0.4459.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.643 |
| 39f287-briarlane-review-note | 0.961 |
| 446234-fastship-department-charges | 1.002 |
| 507c59-storefront-plugin-deploy | 0.776 |
| 78111f-eastlake-clinic-reply | 0.977 |
| 7a1d9e-eastvale-board-pivot | 0.539 |
| ArcadeData__arcadedb-4455 | 1.236 |
| Soju06__codex-lb-744 | 1.337 |
| b6e11d-calculate-total-shipping-emissions | 1.296 |
| e75ffc-patientbilling-cache-owner | 0.951 |
| finance-4035 | 0.582 |
| finance-4060 | 0.806 |
| floci-io__floci-1021 | 1.275 |
| kestra-io__kestra-16119 | 1.019 |
| microsoft__typescript-go-4194 | 1.590 |
| mui__base-ui-4903 | 1.137 |
| operations-1263 | 0.632 |
| operations-1398 | 0.586 |
| oxc-project__oxc-22623 | 1.302 |
| rest-sh__restish-337 | 1.034 |
| sales-503 | 1.190 |
| support-1423 | 0.712 |
| support-1481 | 0.628 |
| support-1580 | 0.752 |

**Gate.** Candidate solved 51, codemode 50 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.6612 that the candidate solves fewer: PASS.

## Candidate against default

**Primary.** R = 0.950 over 24 tasks (geomean of median candidate / median default cost), two-sided sign-flip p = 0.4477.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.456 |
| 39f287-briarlane-review-note | 1.014 |
| 446234-fastship-department-charges | 0.889 |
| 507c59-storefront-plugin-deploy | 0.884 |
| 78111f-eastlake-clinic-reply | 1.000 |
| 7a1d9e-eastvale-board-pivot | 0.718 |
| ArcadeData__arcadedb-4455 | 0.986 |
| Soju06__codex-lb-744 | 1.115 |
| b6e11d-calculate-total-shipping-emissions | 1.266 |
| e75ffc-patientbilling-cache-owner | 0.905 |
| finance-4035 | 0.725 |
| finance-4060 | 0.673 |
| floci-io__floci-1021 | 0.952 |
| kestra-io__kestra-16119 | 0.938 |
| microsoft__typescript-go-4194 | 1.748 |
| mui__base-ui-4903 | 1.943 |
| operations-1263 | 0.528 |
| operations-1398 | 0.629 |
| oxc-project__oxc-22623 | 1.336 |
| rest-sh__restish-337 | 1.069 |
| sales-503 | 1.147 |
| support-1423 | 0.792 |
| support-1481 | 0.568 |
| support-1580 | 0.759 |

**Gate.** Candidate solved 51, default 42 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.9784 that the candidate solves fewer: PASS.
