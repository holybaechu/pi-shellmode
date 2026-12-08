# ab-heldout-opus-5-5-codemode-default

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: codemode = pi:codemode, default = pi:default, candidate = c55632d8f5a21f0eee204cf3ad2bd2e9e379454a (c55632d8f5a2)

## Candidate against codemode

**Primary.** R = 1.010 over 24 tasks (geomean of median candidate / median codemode cost), two-sided sign-flip p = 0.8668.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 0.841 |
| 39f287-briarlane-review-note | 0.940 |
| 446234-fastship-department-charges | 1.056 |
| 507c59-storefront-plugin-deploy | 1.139 |
| 78111f-eastlake-clinic-reply | 0.813 |
| 7a1d9e-eastvale-board-pivot | 1.271 |
| ArcadeData__arcadedb-4455 | 0.972 |
| Soju06__codex-lb-744 | 2.114 |
| b6e11d-calculate-total-shipping-emissions | 1.262 |
| e75ffc-patientbilling-cache-owner | 1.266 |
| finance-4035 | 0.890 |
| finance-4060 | 0.942 |
| floci-io__floci-1021 | 1.287 |
| kestra-io__kestra-16119 | 1.006 |
| microsoft__typescript-go-4194 | 1.246 |
| mui__base-ui-4903 | 1.119 |
| operations-1263 | 0.408 |
| operations-1398 | 0.897 |
| oxc-project__oxc-22623 | 1.194 |
| rest-sh__restish-337 | 1.310 |
| sales-503 | 0.727 |
| support-1423 | 0.917 |
| support-1481 | 0.720 |
| support-1580 | 0.955 |

**Gate.** Candidate solved 60, codemode 59 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.6964 that the candidate solves fewer: PASS.

## Candidate against default

**Primary.** R = 0.963 over 24 tasks (geomean of median candidate / median default cost), two-sided sign-flip p = 0.4369.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 0.777 |
| 39f287-briarlane-review-note | 0.845 |
| 446234-fastship-department-charges | 0.895 |
| 507c59-storefront-plugin-deploy | 0.970 |
| 78111f-eastlake-clinic-reply | 0.901 |
| 7a1d9e-eastvale-board-pivot | 1.157 |
| ArcadeData__arcadedb-4455 | 0.818 |
| Soju06__codex-lb-744 | 1.742 |
| b6e11d-calculate-total-shipping-emissions | 1.257 |
| e75ffc-patientbilling-cache-owner | 1.291 |
| finance-4035 | 0.867 |
| finance-4060 | 0.922 |
| floci-io__floci-1021 | 1.023 |
| kestra-io__kestra-16119 | 1.037 |
| microsoft__typescript-go-4194 | 1.139 |
| mui__base-ui-4903 | 0.909 |
| operations-1263 | 0.571 |
| operations-1398 | 0.903 |
| oxc-project__oxc-22623 | 1.072 |
| rest-sh__restish-337 | 1.280 |
| sales-503 | 0.699 |
| support-1423 | 0.971 |
| support-1481 | 0.814 |
| support-1580 | 0.866 |

**Gate.** Candidate solved 60, default 65 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.0898 that the candidate solves fewer: PASS.
