# Pre-registration: ab-heldout-opus-5-5-prompt

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** Shellmode replaces Pi's default system prompt with a short one. Does that change cost on Opus 5.5, and does it solve fewer tasks?
- **Baseline.** main = 04bf6919e76074e05e1731d5b28094e292bf2965, set with `ab --baseline 04bf6919e76074e05e1731d5b28094e292bf2965`
- **Candidate.** prompt-main = c815648b6d866fc9b04e3399eb99461798dac41e, 04bf691 plus that one commit, set with `ab --candidate c815648b6d866fc9b04e3399eb99461798dac41e`; diff in the package:
  - src/prompt.ts (new) and src/index.ts: in `before_agent_start`, when a Shellmode shell is active and no custom system prompt is set, Shellmode sets Pi's `customPrompt`. Pi then sends it in place of its preamble, `<tools>`, `<rules>` and `<docs>` sections, and still sends project context, skills, cwd and `mcp_servers`.
  - The prompt covers a minimal loop, the approach is the model's to manage, aim for efficient and accurate work, the declared tools on one line, and "reply without calling a tool when done, saying what was produced and where". A one-line pointer to Pi's docs replaces Pi's docs block.
  - The preamble a bash-only session gets, before Pi's `<cwd>` and other kept sections:

    > You are a coding agent. You run inside Pi, a minimal harness: one loop that sends this conversation to you, runs the tools you call, and appends their results. Nothing else is decided for you. How you approach the task and how you use your context are yours to manage. Your goal is to complete the task as efficiently and accurately as possible, giving it your best effort.
    >
    > Tool: bash.
    > - You can inspect PI_* environment variables for current model and session details.
    >
    > When the task is done, reply without calling a tool: that reply ends your turn, so say what was produced and where.
    >
    > Pi's own documentation is in <Pi's README>, <docs> and <examples>. Read it only when asked about Pi itself.

  - README.md, CHANGELOG.md, docs: text only.
- **Model.** claude-opus-5-5, Pi 1.7.0 defaults
- **Split and reps.** heldout, 3 reps per task and arm, 144 runs. Tasks from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
- **Concurrency.** Runs at the same time as `ab-heldout-opus-5-5-shell-edits-prompt`, 3 runs at once each, so 6 share the machine (16 CPUs, 16 GB for Docker). That breaks the README's "at most 3 tasks at once" to halve the wall time. Contention slows both arms alike within each pair; cost is tokens, so it moves R only through timeouts, which count as unsolved with their cost.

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
- **Expected effect.** R about 0.97 (0.90 to 1.05), so no difference by the rule, and the gate passes. Why:
  - `dry` on Opus (bench/jobs in the worktree t3-dcb6a30b, run 2026-12-06 23:4x) measured the first request (system prompt plus tools JSON) 829 chars smaller on every source (ShellBench 4,562 to 3,733). Only Bash is declared in both arms.
  - The prompt text is cached after the first request, so its size alone costs little.
  - Behavior could move cost either way: "as efficiently and accurately as possible" and the end-of-task line may shorten runs, while dropping "Be concise in your responses" may lengthen replies. Neither is measured yet.
- **Noise floor.** There is no Opus A/A. The Sonnet held-out A/A in `bench/results/aa-heldout-sonnet-5-5-20261206` stands in for it, a stated deviation from "another model needs its own A/A": R 1.062, p 0.34, per-task log ratio sd 0.277 (SWE-rebench 0.44, AutomationBench 0.13, ShellBench 0.07), gate 52 against 49 over 72 pairs. The decision rule does not depend on it. It only says this run can detect large effects, not a few percent.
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
