# Pre-registration: ab-heldout-{sonnet,opus}-5-5-output-cap

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** Shellmode at b76d37d (PR #14) shows the model more of long output, from Pi's saved file when Pi already cut it. It lists flag defaults and gives the hidden edit and write tools' usage notes. On the held-out tasks, does it cost no more than origin/main and solve no fewer?
- **Why we ask.**
  - In the A/B/C (`bench/results/ab-heldout-{sonnet,opus}-5-5-codemode-default`), Shellmode at c55632d showed no difference against codemode (only mode) or Pi's default.
  - Per source, it was cheaper on AutomationBench (0.71 to 0.82) and dearer on SWE-rebench (1.10 to 1.25).
  - Reading those runs pointed at four causes:
    - Shellmode's 10 KiB / 256-line cap made models re-read files and logs in pieces.
    - Pi's own 50 KB cut keeps only the tail, so Shellmode's head was the middle of the output.
    - `--list` showed no flag defaults.
    - Hiding edit and write also hid Pi's guidance on them.
- **Baseline.** origin/main = f2e9b8a4bed43493b3a798a74840a26344fdaa5a, set with `ab --baseline f2e9b8a4bed43493b3a798a74840a26344fdaa5a`.
- **Candidate.** b76d37d3abc56aa90b422b6f9a5e33d374b930f7, the head of PR #14, set with `ab --candidate b76d37d3abc56aa90b422b6f9a5e33d374b930f7`. The package differs from the baseline in these files:
  - **src/output-cap.ts.**
    - The cap goes from 10,240 bytes / 256 lines to 32,768 / 1,000.
    - A half keeps whole lines. A line over 512 bytes that does not fit shows its start at the end of the head, or its end at the start of the tail.
    - When Pi cut the output and saved it, the head and tail come from Pi's file through bounded reads. The marker names that file in place of Pi's `[Showing ...]` line.
    - A line like Pi's counts as Pi's only under four conditions:
      - it ends the text, followed by nothing or one of Pi's status lines;
      - Pi's details say Pi truncated;
      - it names the file those details name;
      - or it says Pi could not save the file.
  - **src/command.ts.** `--list` and the shell description show each flag's short default. When Shellmode hides edit and write, the shell description carries their usage notes in shell terms.
  - **src/index.ts.** Wiring for the two above.
  - **README and CHANGELOG.** Text only.
  - Tests and docs also changed, but the package does not ship them.
- **Harness.** Branch test/bench-output-cap-ab at 0d3b356fa72a, the head of PR #15 rebased on origin/main.
  - Both arms' containers get `python3` and `jq` before Pi installs. Results recorded before PR #15 ran without them in some task images. So this run's costs are not comparable with earlier experiments. Within this run, both arms have them.
  - The run goes from its own worktree, so no other checkout's branch switch can reach it.
- **What the model sees.**
  - **SWE-rebench and ShellBench.** These tasks have no MCP server. Shellmode's model gets bash alone and no Shellmode section, and Shellmode hides read, edit and write in both arms.
    - The candidate's bash description adds the edit and write notes, 175 chars more on every request.
    - Every shell call's output goes through each arm's own cap.
  - **AutomationBench.** These tasks have one MCP server, zapier, which the model calls as `shellmode zapier <tool> --flags`.
    - The section reaches the model from the second request on.
    - From the second request on, Pi's tool message also carries the 175 chars.
    - All 8 held-out tasks' zapier tools have schema defaults the candidate's `shellmode zapier --list` shows: 6 to 12 per task.
- **Dry run.** No model calls in either dry run.
  - **First run:** `dry --baseline new=3898cdf2c965... old=f2e9b8a4bed4...` (bench/jobs/dry-20261208-200001). Here `old` is the baseline, and the dry candidate is the working tree, which equals it.
    - All 12 agent jobs and the judge PASS.
    - The probes show `python3` and `jq` in every arm, and only `bash` is declared.
    - No telltale hits and no token in any capture.
  - **Second run:** b76d37d differs from 3898cdf only in the Pi-line check above. Its dry run is `dry --baseline new=b76d37d3abc5...` (bench/jobs/dry-20261208-203036). All 8 agent jobs and the judge PASS, with the same first-request sizes as the first run.
  - First request, system prompt plus tools JSON, in chars:

    | task | candidate | baseline |
    |---|---|---|
    | swe-rebench:teng-lin__notebooklm-py-826 | 5,900 | 5,725 |
    | shellbench:79115d-make-text-note | 2,921 | 2,746 |
    | automationbench:finance-4060 | 3,238 | 3,063 |
    | terminal-bench:cad-model (not in this run) | 2,921 | 2,746 |

  - The 175 chars are the note "Edit an existing file by replacing only the text that changes, and make all of one file's changes in one call. Write a whole file only when it is new or rewritten in full." Only the candidate's capture carries it.
  - The dry probe runs `shellmode --list`, not `shellmode zapier --list`, so it does not show the defaults.
- **Review.** An independent review by antigravity/gemini-4-neon (thought_level xhigh) of 3898cdf and an earlier draft gave NOT READY. It verified:
  - the diff;
  - the captures and the 175 chars;
  - the AutomationBench defaults;
  - the A/B/C and A/A numbers;
  - the alternating arm order (12 of 12 per source and rep);
  - the plan of 144 runs per model.

  Its findings are fixed here:
  - a cap skip through a line the command printed, which led to b76d37d;
  - wrong marker forms in the manipulation check;
  - an understated held-out caveat;
  - an overstated harm test, which led to the R guard below;
  - small wording slips.

  These fixes were not reviewed again. This is a stated deviation.
- **Model.** Two experiments, on claude-sonnet-5-5 and claude-opus-5-5, with Pi 1.7.0 defaults (thinking medium) in both arms.
- **Split, sources and reps.** The held-out split with all three sources: 8 SWE-rebench, 8 ShellBench and 8 AutomationBench tasks. Each task runs 3 reps per arm. That is 144 runs per model and 288 in all. Tasks come from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
- **Held-out caveat.** This split is in-sample for PR #14, and this run is exploratory.
  - The four causes came from reading individual held-out A/B/C trajectories and failures, not only aggregates. Three examples:
    - one AutomationBench run left out `row_count`, whose default is 10, and failed its task;
    - Opus rewrote existing files whole 14 times in 24 SWE-rebench runs, and one run failed from it;
    - cut sizes, and the re-reads that followed them, were inspected.
  - No change is specific to a task.
  - This split also served five earlier held-out experiments.
  - A WIN here is stated with this caveat, and it needs a run on fresh tasks before any cost claim in the README.
  - Both arms are Shellmode, so the frozen set's selection from Shellmode runs favors neither.
- **Run order.** Within a (task, rep), the two arms start one after another, with the first arm alternating.
- **Concurrency.** The two experiments run at the same time, 3 runs at once each and 6 on the machine, as in the A/B/C. This is a stated deviation from the bench's limit of 3. The extra load can add SWE-rebench timeouts, in both arms alike.

## Decision

- **Solved gate (primary).** Per model, as in `bench/preregistration.md`.
  - It counts the (task, rep) pairs graded in both arms.
  - It FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
- **Cost.** Per model, R over the 24 tasks is the geometric mean of (median candidate cost / median baseline cost). Its p is a two-sided paired sign-flip test with 50,000 seeded flips.
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
  - A WIN that fails the gate is reported as a LOSS.
- **R guard.** The cost is WORSE if R ≥ 1.05 on both models, whatever the p-values.
- **Verdict.**
  - KEEP if both gates pass, neither model's cost is a LOSS, and the cost is not WORSE. PR #14 then merges.
  - A cost claim is stated only if both models WIN, and with the held-out caveat.
  - Otherwise DROP. The counts below go in the report, and the owner decides which part to back out.
- **Secondary (reported, no claim).** Per model:
  - R per source.
  - Solved runs per arm and source.
  - A per-source result is never stated as a win.
- **Manipulation check (reported, no decision).**
  - Each run's recorded package is its arm's: candidate `pi-shellmode-40129e2fe9796b03.tar`, baseline `pi-shellmode-df2870c9bbecbdff.tar`.
  - Cut markers:
    - The whole-line form, `[... N line(s) omitted. Full output: <path>]`, is the same in both arms.
    - Only the candidate can show three forms: `the rest of the line above`, `the start of the line below`, and `the middle of the line above omitted. The line below is its end.`
    - Any baseline run with one of them is listed.
  - A candidate tool result can still end with Pi's `[Showing ...]` line and `Full output:` in three cases:
    - only Pi's final flush crossed its limit on a timeout or abort;
    - Pi's file could not be read, or its head and tail met;
    - the command printed such a line.

    Those results are counted and listed.
- **Mechanism counts (reported, no decision).** Per arm and source:
  - median turns and output tokens;
  - runs with at least one cut call, and cut calls per run;
  - runs whose shell calls use `python3` or `jq`;
  - AutomationBench calls refused for a missing required flag or a flag value that was not JSON, from `bench/wrong_names.py`.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
  - The runner reruns limits, watchdog kills and infra errors on its own. After 3 errors a run is given up, then excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - A task without a graded run with a recorded cost in both arms drops out of R. Its runs still count in the gate.
  - Nothing else is rerun or dropped.
- **Expected effect.** These are guesses.
  - **SWE-rebench: R about 0.88 (0.70 to 1.05).** Fewer re-reads and fewer turns. Each output is longer, though, and it stays in context.
  - **ShellBench: R about 1.00.** Outputs are short, and the notes add about 45 tokens a request.
  - **AutomationBench: R about 0.98.** Defaults may save a few calls.
  - **Pooled: R about 0.95 on each model.** Gates pass.
- **Power.** This run can detect only large effects in either direction.
  - **Why.** SWE-rebench carries about 90% of the pooled variance. From the A/A sds, the standard error of the pooled log R is about 0.055.
  - **WIN.** At a true R of 0.95, a WIN has about a 9% chance per model, and under 1% on both.
  - **Harm under the LOSS rule alone (reviewer's simulation).**
    - A 20% rise on SWE-rebench alone is flagged about 15% of the time per model.
    - A uniform 10% rise is kept 34% of the time.
  - **The R guard (normal approximation).**
    - It flags a uniform 10% rise about 64% of the time, and a 20% SWE-rebench-only rise about 35%.
    - With no true change, it raises a false alarm about 4% of the time if the models are independent. The Sonnet A/A alone reached R 1.062.
  - **The gate** fails only on a net drop of about 8 to 10 solved runs out of 72.
  - **Bundling.** All four changes are measured as one bundle, so opposite effects can cancel.
- **Noise floor.** From the Sonnet held-out A/A (`bench/results/aa-heldout-sonnet-5-5-20261206`):
  - R 1.062, p 0.34.
  - Per-task log ratio sd 0.277: SWE-rebench 0.44, AutomationBench 0.13, ShellBench 0.07.
  - There is no Opus A/A, so the Sonnet one stands in. This is a stated deviation.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

As in `bench/preregistration.md`. claude-sonnet-5-5 at thinking high, in plain Pi 1.7.0, judges ShellBench runs, the same for both arms. Judge cost is recorded separately and never enters R.
