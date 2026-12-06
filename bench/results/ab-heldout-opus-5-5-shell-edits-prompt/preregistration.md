# Pre-registration: ab-heldout-opus-5-5-shell-edits-prompt

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** With Shellmode's short system prompt in both arms, does leaving Pi's `edit` and `write` out of the `tool` command, so the model edits files with the shell, change cost on Opus 5.5, and does it solve fewer tasks? The same question on Sonnet 5.5, with Pi's default prompt, gave no difference (`bench/results/ab-heldout-sonnet-5-5-shell-edits`, R 0.943, p 0.13, gate 50 against 46).
- **Baseline.** prompt-main = c815648b6d866fc9b04e3399eb99461798dac41e: origin/main 04bf691 plus the prompt commit c815648, set with `ab --baseline c815648b6d866fc9b04e3399eb99461798dac41e`
- **Candidate.** shell-edits-prompt = 1dee71c8740f1b726dc31e49199f7230bbfc094f: shell-edits rebased onto 04bf691, plus the same prompt commit cherry-picked, set with `ab --candidate 1dee71c8740f1b726dc31e49199f7230bbfc094f`. The package differs from the baseline only by the shell-edit commits:
  - src/command.ts: `tool` excludes `edit` and `write`. The search/replace and `tool write <path>` stdin forms, the edit guidance and the path rebasing are deleted. The rewritten `mcp_servers` note names `tool --list`, `tool <name> --key value` and `tool <name> --help`.
  - src/index.ts, src/protocol.mjs, src/dispatcher.mjs, src/bridge.ts: nested calls pass their arguments unchanged, the bridge request has no `cwd`, and only `tool <name> -` reads stdin.
  - README.md, CHANGELOG.md, docs: text only.
- **Both arms.** The prompt commit replaces Pi's default preamble, `<tools>`, `<rules>` and `<docs>` with a short prompt. Both arms send the same system prompt; they differ in the bash tool's description.
- **Model.** claude-opus-5-5, Pi 1.7.0 defaults
- **Split and reps.** heldout, 3 reps per task and arm, 144 runs. Tasks from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
- **Concurrency.** Runs at the same time as `ab-heldout-opus-5-5-prompt`, 3 runs at once each, so 6 share the machine (16 CPUs, 16 GB for Docker). That breaks the README's "at most 3 tasks at once" to halve the wall time. Contention slows both arms alike within each pair; cost is tokens, so it moves R only through timeouts, which count as unsolved with their cost.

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
  - A planned network change at 01:00 on 2026-12-07 stops the supervisor at 00:56 and resumes it once the API answers again. Attempts it interrupts rerun as infra errors.
- **Expected effect.** R about 1.0 (0.95 to 1.05), so no difference by the rule, and the gate passes. Why:
  - On Sonnet the same change gave R 0.943 with one task (typescript-go-4194, 0.46) carrying most of it. Without it, R was 0.973.
  - Sonnet used `tool edit` or `tool write` in 6 of 24 SWE-rebench baseline runs and none elsewhere; every run already edited with the shell.
  - `dry` on Opus (bench/jobs/dry-20261206-234120) measured the first request (system prompt plus tools JSON) 1,816 chars smaller on SWE-rebench and ShellBench (ShellBench 3,733 to 1,917) and 1,728 smaller on AutomationBench (3,909 to 2,181). Both arms open with the same preamble, and only Bash is declared in both. That text is cached after the first request, so it costs little.
  - Against it: on 2026-12-01, with older code and other tasks, Opus with edit removed from Shellmode trended worse. A LOSS or a failed gate here would say Opus edits worse through the shell than through `tool edit`.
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
