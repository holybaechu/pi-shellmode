# Pre-registration: ab-heldout-sonnet-5-5-shorter-section

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** The candidate cuts the shell section's lines that runs did not use, and removes the stdin JSON form (`shellmode <group> <tool> -`) from the code. Does it keep the solved rate and cost no worse than main?
- **Why we ask.**
  - The goal is less code and a shorter prompt with no lost solve rate.
  - In the 60 candidate runs of `bench/results/ab-dev-{opus,sonnet}-5-5-shellmode-command`, these are the runs that used each part of the section:
    - `shellmode <group> --list`: 60.
    - `&` and `wait`: 17.
    - `--json`: 7.
    - `--help`: 3.
    - The stdin form, `xargs -P`, `null` as a flag value, and checks of the exit code: 0 each.
  - Those counts come from the dev tasks. The held-out tasks below were not read for this change.
- **Baseline.** main = ed91335c0d72594ff3abccec333a7dbc393a6a24, with Pi's default system prompt, set with `ab --baseline ed91335c0d72594ff3abccec333a7dbc393a6a24`.
- **Candidate.** d2dd43d3f1d61b939e20a1d7a038bc9468654371, set with `ab --candidate d2dd43d3f1d61b939e20a1d7a038bc9468654371`. The package differs from the baseline in these files:
  - **src/command.ts.** The stdin form's parser, its `-` error, its usage line and its `--help` line are gone. `parseCommand`, `runCommand` and `formatHelp` lose their `stdin` and `syntax` parameters. `ShellSyntax` keeps `shell`, `mixes` and `parallel`. `describeShell` writes the shorter section below.
  - **src/protocol.mjs.** `readsStdin` and the request's `stdin` field are gone.
  - **src/dispatcher.mjs.** It no longer reads stdin.
  - **src/shims.ts.** The PowerShell shim no longer forwards piped input.
  - **src/bridge.ts, src/index.ts.** The `stdin` field is gone.
  - **Tests, docs and CHANGELOG.** Tests and text only. `src/` goes from 1,369 to 1,318 lines.
- **What the model sees in this setup.**
  - The `mcp_servers` note is the same in both arms. The model's first request goes out before the server connects, so the bash description has no Shellmode section on turn 1 in either arm. In the dev runs above, every run's first request had the 248-char Pi bash description.
  - From the second request on, the bash description carries the section.
  - Candidate section, from `dry` on finance-4060 (bench/jobs/dry-20261207-213142, second request):
    ```text
    In this shell, `shellmode` runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.
    - `shellmode <group> <tool> --key value`, with the flags `shellmode <group> --list` lists. `<json>` flags take JSON.
    - `shellmode <group> <tool> --help` describes a tool. `shellmode --json <group> <tool> ...` prints its structured output as JSON.
    - Errors go to stderr with a nonzero exit code. `shellmode` works only while this bash call runs.
    - Run independent calls in parallel with `&` and `wait`.
    Groups:
    - zapier (6 tools)
    ```
  - The baseline section has the same first sentence and Groups block. In place of the four lines above it has five, which add `--key=value`, bare booleans, `null`, the stdin form, the exit codes 0 to 3, background jobs and `xargs -P`.
- **Dry run.** `dry --tasks automationbench:finance-4060` (bench/jobs/dry-20261207-213142): both arms PASS. The first request is 3,063 chars in both arms. The second request is 15,126 chars in the baseline and 14,691 in the candidate, 435 fewer.
- **Review.** An independent review of main...d2dd43d by antigravity/gemini-4-neon (thought_level xhigh) gave two verdicts.
  - **READY to measure.** The first request is byte for byte the same in both arms. From the second request on, the section matches `describeShell` byte for byte, with no `bench/telltale.py` hits. The only other changes the model can see are the stdin form's lines leaving `--help` and usage output, and a lone `-` now exiting 2. Every tool in the 7 cached AutomationBench tasks (28 tools, 194 properties) has a working flag form.
  - **READY to merge.** Its findings are low severity: a stale comment in src/transport.ts, a stale phrase in docs/how-it-works.md, and CHANGELOG wording. Their fixes come after this A/B, so it measures d2dd43d as is.
  - **Lost without the stdin form.** These things no longer have any way through `shellmode`:
    - the literal string "null" sent to a string-or-null flag;
    - root keys that a schema allows only through `additionalProperties`;
    - parameter schemas with no root `properties`;
    - values past the OS argument limits.
  - None of them occurs in these tasks' schemas.
- **Model.** claude-sonnet-5-5, Pi 1.7.0 defaults.
- **Split, sources and reps.** heldout, AutomationBench only (`--split heldout --sources automationbench`), 5 reps per task and arm. That is 8 tasks and 80 runs. Tasks come from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
  - Only AutomationBench sessions have a tool for `shellmode` to call. In SWE-rebench and ShellBench sessions the bash description is Pi's own in both arms, so they cannot show the change.
  - No change was tuned on these tasks.
- **Concurrency.** This runs at the same time as ab-heldout-opus-5-5-shorter-section, 3 runs at once each and 6 on the machine, as on 2026-12-07. This is a stated deviation from the bench's limit of 3.

## Decision

- **Solved gate (primary).** Per model, as in `bench/preregistration.md`. It counts pairs of (task, rep) graded in both arms. It FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
- **Cost.** Per model, the usual statistic over the 8 tasks is R, the geometric mean of (median candidate cost / median baseline cost), with an exact two-sided paired sign-flip p.
  - LOSS if R ≥ 1.10 and p < 0.05. WIN if R ≤ 0.90 and p < 0.05. Otherwise no difference.
- **Wrong-name runs (guard).** As `bench/wrong_names.py` decides, pooled over both experiments (80 runs per arm in each, 160 in all). It is a one-sided Fisher exact test that the candidate has more such runs. WORSE if p < 0.05.
- **Mechanism counts (no decision).**
  - Calls refused for a missing required flag, and for a flag value that was not JSON, from `bench/wrong_names.py`.
  - Candidate calls that try the removed stdin form: a `shellmode` call whose arguments end in a lone `-`.
  - Runs that use `--list`, `--help`, `--json`, and `&` with `wait`, per arm, counted the same way as the 60 dev runs above.
- **Verdict.**
  - KEEP if both gates pass, neither model's cost is a LOSS, and wrong names are not WORSE. The cut then merges.
  - Otherwise DROP. Report the counts, and the owner decides which part to back out.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
  - The runner reruns limits, watchdog kills and infra errors.
  - After 3 errors a run is given up, excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - Nothing else is rerun or dropped.
- **Expected effect.**
  - Gates pass.
  - Cost: R about 0.99 (0.95 to 1.03). The section is about 430 chars shorter, which is about 100 tokens on each request after the first. That is under the noise floor, so this run tests for harm, not for a cost win.
  - Wrong-name runs: 0 to 2 of 80 in each arm.
  - Stdin-form attempts in the candidate: 0 to 1 runs.
- **Noise floor.** Sonnet held-out A/A (`bench/results/aa-heldout-sonnet-5-5-20261206`): AutomationBench per-task log ratio sd 0.13. There is no Opus A/A, so the Sonnet one stands in. This is a stated deviation.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

None. AutomationBench grades each run with its own checks.
