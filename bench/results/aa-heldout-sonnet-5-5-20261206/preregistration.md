# Pre-registration: aa-heldout-sonnet-5-5-20261206

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** None. This is an A/A run: both arms run the same package, so it measures how far R and the solved gate move by chance.
- **Baseline.** cb96996ee773b4de0bcb6b44e83315c1117361c7 (main), set with `ab --baseline cb96996ee773b4de0bcb6b44e83315c1117361c7`
- **Candidate.** cb96996ee773b4de0bcb6b44e83315c1117361c7 (main), set with `ab --candidate cb96996ee773b4de0bcb6b44e83315c1117361c7`; diff: none
- **Model.** claude-sonnet-5-5, Pi 1.7.0 defaults
- **Split and reps.** heldout, 3 reps per task and arm. Tasks from `bench/frozen.json` (as the setup-20261206b chain's first freeze, `freeze --sources swe-rebench shellbench automationbench`, writes it; `ab` records its sha256 in plan.json).

## Decision

- **Primary statistic.** R = geometric mean over tasks of (median candidate cost / median baseline cost). The p-value is from a two-sided paired sign-flip test on the per-task log ratios: exact for 20 tasks or fewer, otherwise 50,000 random flips.
- **Rule.**
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
  - Only a held-out WIN counts as a result. A dev WIN only earns a held-out run.
- **Solved gate.** For each task, d = candidate solved runs minus baseline solved runs, over the reps graded in both arms. Tasks with d = 0 drop out. The gate FAILS when a one-sided paired sign-flip test on the d values gives p < 0.05 that the candidate solves fewer: exact for 20 nonzero d or fewer, otherwise 50,000 random flips. A WIN that fails the gate is reported as a LOSS.
- **Exclusions and reruns.**
  - The runner reruns limits, watchdog kills and infra errors on its own. After 3 errors a run is given up, then excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - A task without a graded run with a recorded cost in both arms drops out of R. Its runs still count in the gate.
  - Nothing else is rerun or dropped.
- **Expected effect and noise floor.** R = 1 expected. This run is the noise floor: report R, the standard deviation of the per-task log ratios, and the gate p. A WIN or a LOSS here is a false positive. With a two-sided p < 0.05 and the R thresholds, each happens at most about 2.5% of the time.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

Fixed on 2026-12-05 for every experiment, from the calibrations in `frozen.json`.

- **Judge model.** claude-sonnet-5-5 at thinking high, in plain Pi 1.7.0, the same for both arms.
- **Why.**
  - Opus judges unless it costs more than the run it grades.
  - On the 14 judged runs of calibrate-sonnet-5-5-20261205-073338, Opus cost more on every one: a median of $0.754 against a median agent cost of $0.074.
  - On the 27 top-up runs, Sonnet cost a median of $0.252 against $0.073. That is still more than the run, but no cheaper judge is allowed.
- **Judge noise.** `rejudge` on the first 10 judged calibration runs, 3 passed and 7 failed, 87 rubric items in all:
  - Opus judging again: 0 of 10 verdicts and 0 of 87 items changed.
  - Sonnet against Opus's verdicts: 0 of 10 verdicts and 1 of 87 items changed.
  - Ten runs only show the flip rate is likely under 30%.
- Judge cost is recorded separately and never enters R.

Freehand compared round means and raw dollar differences; we compare per-task medians as log ratios.
