# ab-heldout-sonnet-5-5-shell-edits

ab on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = 150ac68e23b7318a46e96170dbd74141d9484e79 (150ac68e23b7), candidate = c2c4845b218a6626ad6a4ed9a441c4376b7e9529 (c2c4845b218a)

**Primary.** R = 0.943 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.1316.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 1.014 |
| 39f287-briarlane-review-note | 0.907 |
| 446234-fastship-department-charges | 0.991 |
| 507c59-storefront-plugin-deploy | 0.987 |
| 78111f-eastlake-clinic-reply | 0.827 |
| 7a1d9e-eastvale-board-pivot | 0.877 |
| ArcadeData__arcadedb-4455 | 1.035 |
| Soju06__codex-lb-744 | 0.965 |
| b6e11d-calculate-total-shipping-emissions | 0.908 |
| e75ffc-patientbilling-cache-owner | 1.214 |
| finance-4035 | 0.900 |
| finance-4060 | 0.927 |
| floci-io__floci-1021 | 1.134 |
| kestra-io__kestra-16119 | 0.962 |
| microsoft__typescript-go-4194 | 0.461 |
| mui__base-ui-4903 | 0.879 |
| operations-1263 | 0.814 |
| operations-1398 | 0.970 |
| oxc-project__oxc-22623 | 0.991 |
| rest-sh__restish-337 | 1.035 |
| sales-503 | 1.139 |
| support-1423 | 0.886 |
| support-1481 | 1.265 |
| support-1580 | 0.903 |

**Gate.** Candidate solved 50, baseline 46 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.8684 that the candidate solves fewer: PASS.
