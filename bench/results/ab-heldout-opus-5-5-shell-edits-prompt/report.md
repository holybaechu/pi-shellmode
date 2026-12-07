# ab-heldout-opus-5-5-shell-edits-prompt

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: baseline = c815648b6d866fc9b04e3399eb99461798dac41e (c815648b6d86), candidate = 1dee71c8740f1b726dc31e49199f7230bbfc094f (1dee71c8740f)

**Primary.** R = 0.973 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.3499.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 0.888 |
| 39f287-briarlane-review-note | 0.942 |
| 446234-fastship-department-charges | 0.923 |
| 507c59-storefront-plugin-deploy | 0.938 |
| 78111f-eastlake-clinic-reply | 1.032 |
| 7a1d9e-eastvale-board-pivot | 0.950 |
| ArcadeData__arcadedb-4455 | 1.017 |
| Soju06__codex-lb-744 | 1.221 |
| b6e11d-calculate-total-shipping-emissions | 0.954 |
| e75ffc-patientbilling-cache-owner | 1.061 |
| finance-4035 | 1.011 |
| finance-4060 | 0.861 |
| floci-io__floci-1021 | 1.036 |
| kestra-io__kestra-16119 | 1.095 |
| microsoft__typescript-go-4194 | 0.625 |
| mui__base-ui-4903 | 0.841 |
| operations-1263 | 0.983 |
| operations-1398 | 0.888 |
| oxc-project__oxc-22623 | 1.136 |
| rest-sh__restish-337 | 1.106 |
| sales-503 | 1.062 |
| support-1423 | 1.022 |
| support-1481 | 1.014 |
| support-1580 | 0.935 |

**Gate.** Candidate solved 61, baseline 65 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.1719 that the candidate solves fewer: PASS.
