# ab-heldout-sonnet-5-5-output-cap

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = f2e9b8a4bed43493b3a798a74840a26344fdaa5a (f2e9b8a4bed4), candidate = b76d37d3abc56aa90b422b6f9a5e33d374b930f7 (b76d37d3abc5)

**Primary.** R = 1.076 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.2222.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.418 |
| 39f287-briarlane-review-note | 0.918 |
| 446234-fastship-department-charges | 1.098 |
| 507c59-storefront-plugin-deploy | 1.165 |
| 78111f-eastlake-clinic-reply | 1.067 |
| 7a1d9e-eastvale-board-pivot | 1.678 |
| ArcadeData__arcadedb-4455 | 1.094 |
| Soju06__codex-lb-744 | 0.822 |
| b6e11d-calculate-total-shipping-emissions | 0.819 |
| e75ffc-patientbilling-cache-owner | 1.066 |
| finance-4035 | 1.011 |
| finance-4060 | 0.987 |
| floci-io__floci-1021 | 0.894 |
| kestra-io__kestra-16119 | 0.974 |
| microsoft__typescript-go-4194 | 1.278 |
| mui__base-ui-4903 | 2.894 |
| operations-1263 | 0.985 |
| operations-1398 | 1.159 |
| oxc-project__oxc-22623 | 0.801 |
| rest-sh__restish-337 | 0.985 |
| sales-503 | 0.883 |
| support-1423 | 0.908 |
| support-1481 | 1.117 |
| support-1580 | 0.947 |

**Gate.** Candidate solved 53, baseline 50 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.8491 that the candidate solves fewer: PASS.
