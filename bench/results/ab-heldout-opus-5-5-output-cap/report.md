# ab-heldout-opus-5-5-output-cap

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: baseline = f2e9b8a4bed43493b3a798a74840a26344fdaa5a (f2e9b8a4bed4), candidate = b76d37d3abc56aa90b422b6f9a5e33d374b930f7 (b76d37d3abc5)

**Primary.** R = 1.017 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.5060.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.083 |
| 39f287-briarlane-review-note | 1.189 |
| 446234-fastship-department-charges | 1.019 |
| 507c59-storefront-plugin-deploy | 0.878 |
| 78111f-eastlake-clinic-reply | 0.961 |
| 7a1d9e-eastvale-board-pivot | 1.069 |
| ArcadeData__arcadedb-4455 | 0.957 |
| Soju06__codex-lb-744 | 1.012 |
| b6e11d-calculate-total-shipping-emissions | 0.898 |
| e75ffc-patientbilling-cache-owner | 0.732 |
| finance-4035 | 1.135 |
| finance-4060 | 1.177 |
| floci-io__floci-1021 | 0.895 |
| kestra-io__kestra-16119 | 1.110 |
| microsoft__typescript-go-4194 | 1.067 |
| mui__base-ui-4903 | 1.215 |
| operations-1263 | 1.082 |
| operations-1398 | 1.061 |
| oxc-project__oxc-22623 | 0.865 |
| rest-sh__restish-337 | 1.107 |
| sales-503 | 0.930 |
| support-1423 | 0.981 |
| support-1481 | 1.064 |
| support-1580 | 1.075 |

**Gate.** Candidate solved 57, baseline 64 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.0461 that the candidate solves fewer: FAIL.
