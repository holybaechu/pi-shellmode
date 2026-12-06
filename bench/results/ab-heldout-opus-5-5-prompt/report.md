# ab-heldout-opus-5-5-prompt

ab on claude-opus-5-5; judge claude-sonnet-5-5; arms: baseline = 04bf6919e76074e05e1731d5b28094e292bf2965 (04bf6919e760), candidate = c815648b6d866fc9b04e3399eb99461798dac41e (c815648b6d86)

**Primary.** R = 0.985 over 24 tasks (geomean of median candidate / median baseline cost), two-sided sign-flip p = 0.5367.

| task | ratio |
|---|---|
| 127933-radnor-portal-handoff | 0.866 |
| 39f287-briarlane-review-note | 1.235 |
| 446234-fastship-department-charges | 0.963 |
| 507c59-storefront-plugin-deploy | 1.026 |
| 78111f-eastlake-clinic-reply | 0.820 |
| 7a1d9e-eastvale-board-pivot | 0.865 |
| ArcadeData__arcadedb-4455 | 0.812 |
| Soju06__codex-lb-744 | 0.985 |
| b6e11d-calculate-total-shipping-emissions | 0.903 |
| e75ffc-patientbilling-cache-owner | 1.002 |
| finance-4035 | 0.977 |
| finance-4060 | 1.014 |
| floci-io__floci-1021 | 0.989 |
| kestra-io__kestra-16119 | 1.093 |
| microsoft__typescript-go-4194 | 1.123 |
| mui__base-ui-4903 | 1.032 |
| operations-1263 | 1.143 |
| operations-1398 | 0.880 |
| oxc-project__oxc-22623 | 1.029 |
| rest-sh__restish-337 | 0.834 |
| sales-503 | 1.086 |
| support-1423 | 0.922 |
| support-1481 | 1.253 |
| support-1580 | 0.945 |

**Gate.** Candidate solved 60, baseline 62 over 72 (task, rep) pairs graded in both arms; one-sided exact sign test p = 0.3438 that the candidate solves fewer: PASS.
