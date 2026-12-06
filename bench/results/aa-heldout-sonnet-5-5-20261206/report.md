# aa-heldout-sonnet-5-5-20261206

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = cb96996ee773b4de0bcb6b44e83315c1117361c7 (cb96996ee773), candidate = cb96996ee773b4de0bcb6b44e83315c1117361c7 (cb96996ee773)

**Primary.** R = 1.062 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.3406.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.191 |
| 39f287-briarlane-review-note | 1.051 |
| 446234-fastship-department-charges | 1.012 |
| 507c59-storefront-plugin-deploy | 1.033 |
| 78111f-eastlake-clinic-reply | 1.067 |
| 7a1d9e-eastvale-board-pivot | 1.167 |
| ArcadeData__arcadedb-4455 | 0.962 |
| Soju06__codex-lb-744 | 0.841 |
| b6e11d-calculate-total-shipping-emissions | 1.069 |
| e75ffc-patientbilling-cache-owner | 0.987 |
| finance-4035 | 0.802 |
| finance-4060 | 0.884 |
| floci-io__floci-1021 | 0.925 |
| kestra-io__kestra-16119 | 0.763 |
| microsoft__typescript-go-4194 | 2.611 |
| mui__base-ui-4903 | 2.073 |
| operations-1263 | 0.908 |
| operations-1398 | 1.225 |
| oxc-project__oxc-22623 | 1.156 |
| rest-sh__restish-337 | 1.209 |
| sales-503 | 0.999 |
| support-1423 | 0.825 |
| support-1481 | 0.897 |
| support-1580 | 0.978 |

**Gate.** Candidate solved 52, baseline 49 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.7878 that the candidate solves fewer: PASS.
