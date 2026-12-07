# Pre-registration: ab-heldout-sonnet-5-5-shell-edits

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** Pi's `edit` and `write` leave the `tool` command, so the model edits files with the shell and sees one tool with no edit guidance. Does that change cost, and does it solve fewer tasks?
- **Baseline.** main = 150ac68e23b7318a46e96170dbd74141d9484e79, set with `ab --baseline 150ac68e23b7318a46e96170dbd74141d9484e79`
- **Candidate.** c2c4845b218a6626ad6a4ed9a441c4376b7e9529 (branch shell-edits), set with `ab --candidate c2c4845b218a6626ad6a4ed9a441c4376b7e9529`; diff in the package:
  - src/command.ts: `tool` excludes `edit` and `write`; the search/replace and `tool write <path>` stdin forms, the edit guidance and the path rebasing are deleted.
  - src/command.ts: Pi's `mcp_servers` section, as Shellmode rewrites it, also names `tool <name> --key value` and `tool <name> --help`. Without edit and write, a session whose only callable tools are MCP tools at codemode exposure, as in AutomationBench, gets no Shellmode section, so this note is the only place that says how to run one.
  - src/index.ts: nested calls pass their arguments unchanged.
  - src/protocol.mjs, src/dispatcher.mjs, src/bridge.ts: the bridge request has no `cwd`; only `tool <name> -` reads stdin.
  - bin/tool: one comment line.
  - README.md, CHANGELOG.md: text only.
- **Model.** claude-sonnet-5-5, Pi 1.7.0 defaults
- **Split and reps.** heldout, 3 reps per task and arm, 144 runs. Tasks from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).

## Decision

- **Primary statistic.** R = geometric mean over tasks of (median candidate cost / median baseline cost). The p-value is from a two-sided paired sign-flip test on the per-task log ratios: exact for 20 tasks or fewer, otherwise 50,000 random flips.
- **Rule.**
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
  - Only a held-out WIN counts as a result. A dev WIN only earns a held-out run.
- **Solved gate.** Pair each (task, rep) graded in both arms. W counts the pairs only the candidate solved, L the pairs only the baseline solved. Pairs both arms solved or both failed do not count. The gate FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer, with p the chance that W + L fair coin flips give W or fewer heads. With W + L = 0, p is 1. A WIN that fails the gate is reported as a LOSS.
- **Exclusions and reruns.**
  - The runner reruns limits, watchdog kills and infra errors on its own. After 3 errors a run is given up, then excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - A task without a graded run with a recorded cost in both arms drops out of R. Its runs still count in the gate.
  - Nothing else is rerun or dropped.
- **Expected effect.** R about 0.98, so no difference by the rule, and the gate passes. Why:
  - On main's A/A runs, the model used `tool edit` or `tool write` in 8 of 144 runs, all SWE-rebench, and ran shell commands that look like file writes (`sed -i`, redirected heredocs, inline Python, by a pattern match) in all 96 SWE-rebench and ShellBench runs (`.audit/edit_usage.py`, not committed). So the change mostly removes description text that every request carries.
  - `dry` measured the first request (system prompt plus tools JSON) at 1,816 chars smaller on SWE-rebench and ShellBench (ShellBench 4,562 to 2,746) and 1,728 chars smaller on AutomationBench (4,738 to 3,010). That text is cached after the first request, so it costs little. The A/A noise floor (sd 0.277) is far larger than the expected effect, so this run can only show a large regression in cost or solved runs.
  - A LOSS or a failed gate would say the shell is a worse editor than `tool edit` on the SWE-rebench runs that used it.
- **Noise floor.** Held-out on Sonnet 5.5, from the A/A run in `bench/results/aa-heldout-sonnet-5-5-20261206`: both arms cb96996, 3 reps, 144 runs. Another split or model needs its own A/A.
  - R = 1.062, two-sided p = 0.34.
  - The per-task log ratios have a standard deviation of 0.277, and single tasks ranged from 0.76 to 2.61. SWE-rebench spreads most, with 0.44 against 0.13 for AutomationBench and 0.07 for ShellBench.
  - The gate passed with 52 against 49 solved over 72 pairs, p = 0.79.
  - The same code solved fewer runs later in the run: 55 of 72 among each task's 3 earliest runs, 46 of 72 among its 3 latest. `ab` starts both arms of a rep within minutes of each other, so the gate compares only runs that ran side by side.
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

We compare per-task medians as log ratios, not round means or raw dollar differences.
