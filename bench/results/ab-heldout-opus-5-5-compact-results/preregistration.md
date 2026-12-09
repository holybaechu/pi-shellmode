# Pre-registration: ab-heldout-{sonnet,opus}-5-5-compact-results

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** On the held-out AutomationBench tasks, does Shellmode cost less with the change, without solving fewer?
  - The change is three things together. A tool's JSON result printed to the model is shown as a compact view. `--json` on an MCP tool prints the server's data, where main prints Pi's call result around it. One line in the bash description says so.
  - This run cannot tell the three apart.
- **Why we ask.**
  - In the recorded AutomationBench runs of Shellmode, 69% (Opus) and 72% (Sonnet) of `shellmode` calls print their result as text straight to the model, and the result is JSON as the server wrote it. A further 15% (Opus) and 0.4% (Sonnet) print it straight to the model with `--json`.
  - A replay of the 96 recorded runs under the default output limit through the change puts the saving at 9.3% to 10.1% (Opus) and 9.1% to 9.5% (Sonnet) of run cost. That is with two token models, and with the cost of the new description line taken off.
    - Two more token models used in review gave 9.2% on both models, and 10.8% (Opus) and 10.1% (Sonnet).
    - Split by recorded experiment, the same replay gives 8.2% to 11.4% on Opus. The spread between runs is wider than the spread between token models.
    - Turned into this run's statistic, each task's median cost after over before and then the geometric mean, the replay gives R = 0.88 to 0.89 on Opus and 0.90 to 0.91 on Sonnet. The cheap tasks save most, and R weighs tasks equally.
  - The replay leaves out the 42 results that main's limit cut. Two reviewers estimated them and disagree. One rebuilt 34 of them and found the view shows more text of most, which takes 1.4 to 1.7 points off Sonnet's saving and adds 0.1 to 0.2 to Opus's. The other put them at 0.2 points more saving on Sonnet and 1.8 on Opus.
  - A replay holds the model's calls fixed. It cannot show what the model does next with a result it reads differently.
- **Baseline.** Shellmode at origin/main = f77f8e021c1ff1d2d915799dd149aaac96a4b79a.
- **Candidate.** 1f64b8da162b80259a5e00150a5c6922c6363e9a (branch feat/compact-mcp-results, 28 commits on origin/main); diff against origin/main:
  - `src/render.ts` (new): the compact view of a call's printed JSON, and where in a shell call's output it replaces that text. The view is a function of the printed text alone.
  - `src/command.ts`: a call reports the text it printed. `--json` on an MCP tool prints the server's data. The bash description gets one line: "A call's JSON result is shown compactly wherever the output prints it whole. Pipes, files and variables hold the exact JSON."
  - `src/index.ts`, `src/output-cap.ts`: the bash and PowerShell overrides show the view under the same output limit. Over the limit, the model gets the shell's own text when that fits, else the view cut, with the full output in a file as before.
  - `src/transport.ts`: a type export.
  - 14 files of docs, changelog, fixtures and tests.
  - A call without `--json` writes the tool's exact text to the shell as on main, so pipes, files and variables hold the exact JSON.
  - A call with `--json` on an MCP tool writes other bytes than on main, so a script that reads `--json` output sees another shape. In the recorded runs `--json` is on 15% to 29% of Opus's calls and 3% to 5% of Sonnet's.
- **Arms, as run.** `ab --candidate 1f64b8da162b80259a5e00150a5c6922c6363e9a --baseline f77f8e021c1ff1d2d915799dd149aaac96a4b79a --tool-schemas plain --sources automationbench --split heldout --reps 5`, once per model.
- **No stock Pi arm.** An arm of Pi with the tools declared to the model was planned for this run and is left out, to save about $11. `bench/results/ab-heldout-{sonnet,opus}-5-5-plain-schemas` measured Shellmode at main against it on these tasks and this build, at 3 reps: R = 0.750 on Opus and 0.680 on Sonnet, p = 0.0078 each. This run asks only about the change.
- **Tool schemas.** The plain build, as in that run: each tool requires only the parameters with no default, 38 of 513 over these 8 tasks, where upstream requires all 513.
  - The rule: the plain build is used unless that run shows it broken, meaning Shellmode at main solves clearly fewer runs there than on upstream's build in the A/B/C. It solved 21 of 24 (Opus) and 18 of 24 (Sonnet) there, against 19 and 16 on upstream's build. The A/B/C ran Shellmode at c55632d, 20 commits before main, so the two counts are not one commit on two builds.
  - The rule was set while that run was going. There is no dated record of that. Little rests on it, as both arms of this run use the same build.
  - The tools' results, which the change shows differently, are the same in both builds.
- **Harness.** Branch bench/four-runs at b0b164af707b8c43db15907eae55f3f48eb3f9f4, the harness of the plain-schemas run plus its recorded results. The run goes from its own worktree. The harness and the candidate are local, signed commits. Neither branch is on a remote.
- **Dry run.** `dry --baseline render=1f64b8da162b80259a5e00150a5c6922c6363e9a --tool-schemas plain` on the 8 tasks, with no model calls (bench/jobs/dry-20261209-144414). The dry candidate is the working tree, which packs to the same package as origin/main (`pi-shellmode-df2870c9bbecbdff.tar`). The arm named render is this run's candidate (`pi-shellmode-17248e4515ff073d.tar`).
  - All 16 agent jobs PASS. No telltale hits and no token in any capture.
  - Both arms declare bash alone, besides Pi's placeholder.
  - The first request, system prompt plus tools JSON, is 3,063 chars in both arms on every task, and the whole request is the same in both.
  - Shellmode's section reaches the model in the second request, as a message that redeclares bash. There the candidate differs from main by the new description line alone, on all 8 tasks.
  - The dry's stub model calls no tool of the task, and its probe's output is under the output limit. So the dry shows the description and the first two requests. It shows no view and does not reach the limit's code.
- **The view in the bench's environment.** Checked apart from the dry, with no model call: the candidate's tar, unpacked as the bench unpacks it, on Debian 12 with Node v22.23.5 and Pi 1.7.0 installed as Harbor's Pi agent installs them.
  - The change's whole test suite passes there: 236 pass, 0 fail, 1 skipped. That includes the tests that run a real bash against a test MCP server and read the view from the shell call's result.
  - The replay's 631 results come out byte for byte as on the development machine (Windows, Node 24).
  - Node v22.23.5 gives the view each number as the JSON wrote it.
- **Review.** The change was reviewed before this commit.
  - Four rounds of a panel of three reviewers, each finding checked by a second one. The last round, on 77728c5, found no blocker and no major finding.
  - Two independent reviews by antigravity/gemini-4-neon (thought_level xhigh). The first gave NOT READY: a reference to a flag's value could hide a value from the model. References were then removed from the change. The second, on 77728c5, gave READY. With its own JSON parser and a decoder of the view, 50,000 random JSON values gave no view that reads back as another value. Both reports are in the review threads. No file of them is kept in the repo.
  - 1f64b8d holds the small findings of the last two reviews: a text with no view stays whole where another call printed a line of it, docs wording, and tests. No reviewer read 1f64b8d as a whole. On the 589 recorded results of the replay that the limit did not cut, 1f64b8d shows byte for byte what the reviewed commit shows.
  - This pre-registration was checked before launch by three reviewers, for its claims, its design and the launch, each finding checked by a second one. They found no blocker. What they found is in this text.
- **Model.** Two experiments, on claude-sonnet-5-5 and claude-opus-5-5. Pi 1.7.0 defaults (thinking medium).
- **Split and reps.** The held-out split, AutomationBench only: 8 tasks, 5 reps per task and arm. That is 80 runs per model, 160 in all. Tasks from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
- **Selection caveat.**
  - `frozen.json` was picked from Shellmode calibration runs, and earlier Shellmode changes were kept or dropped on this split. Both arms are Shellmode, so neither favors one arm.
  - The view's rules were written with recorded results of these 8 tasks in sight, and the replay above is over runs of these tasks. A replay of 160 other recorded runs gives 8.8% to 9.7%, but those are runs of the same 8 tasks with the same results, so it is no check on other JSON.
  - There is no evidence here on JSON the rules were not written against. The tools are AutomationBench's zapier server in every case. Another server's JSON may compact more or less.
- **Run order.** Within a (task, rep) the two arms start one after the other, and which goes first alternates.
  - The first request is the same in both arms, so the arm that starts second reads the task's instruction from the cache the first arm wrote. That is 1% to 3% of a run's cost. The candidate starts first in 20 of the 40 pairs, and in 2 or 3 of a task's 5. The A/A's noise figure holds this effect too.
- **Concurrency.** Both experiments at the same time, 3 runs at once each and 6 on the machine. A stated deviation from the bench's limit of 3, as in the plain-schemas run. Other work on this machine may run containers at the same time.
- **Cost.** About $15.5 at the plain-schemas run's cost per run of Shellmode at main ($0.136 on Opus, $0.058 on Sonnet): $10.9 on Opus and $4.6 on Sonnet, less what the candidate saves.

## Decision

There is one comparison per model: the candidate against main. This is a held-out run, so a WIN counts as a result.

- **Primary statistic.** R = geometric mean over tasks of (median candidate cost / median baseline cost). The p-value is from a two-sided paired sign-flip test on the per-task log ratios, exact over the 256 sign patterns of 8 tasks.
- **Rule.** Applied to R as `report.md` prints it, to three decimals.
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
- **How no difference is worded.** Registered now, since the expected effect sits at the WIN line.
  - With p < 0.05 and 0.90 < R < 1.00: "cheaper by 1 − R, under the bench's 10% bar; not a WIN".
  - With p ≥ 0.05: "not shown", with R. It is not reported as "no gain".
  - R is reported with its 8 per-task ratios.
- **Sources.** Primary: automationbench. Guard: none. Left out: shellbench and swe-rebench.
  - Named from the diff: the view replaces only the printed JSON of a `shellmode` tool call, and only AutomationBench tasks give `shellmode` a tool to call.
  - Leaving the two out is a stated deviation from the template in two points. Its proof asks that the changed code run only inside a `shellmode` call, and it keeps every source primary for a change to shell output handling. Here the changed output-limit code runs on every shell call.
  - They are left out all the same, because that code does nothing new without a reported call:
    - With no call reported, the view of a shell call's output is that output, and the limit then takes main's branches. A differential test of main's limit against the candidate's with no call reported, over 9,000 random outputs and thrown errors, 5,108 of them over the limit, found 0 that differ. Two reviewers repeated it with their own tests: 0 of 6,000 and 0 of 800.
    - No task of the two sources gives `shellmode` a tool to call. In the 96 recorded Shellmode runs on them in the A/B/C, no run calls `shellmode`.
    - `dry --baseline render=1f64b8da162b80259a5e00150a5c6922c6363e9a` on their 16 held-out tasks (bench/jobs/dry-20261209-145237): on every task the first request is the same in both arms, and so is the second, the probe's own output aside. The probe's output has the same line and char count in both arms. Neither arm gets a Shellmode section there: with no tool to call, `describeShell` returns Pi's own description.
    - Three SWE-rebench tasks (mui__base-ui-4903, kestra-io__kestra-16119, ArcadeData__arcadedb-4455) FAIL the dry's telltale check in both arms alike: their repos' own agent instructions, which Pi puts in the system prompt, hold words such as "benchmark". That is the task, not the change. The other 26 agent jobs PASS.
- **Solved gate.** As in `bench/preregistration.md`, over the 40 (task, rep) pairs per model. A WIN that fails the gate is reported as a LOSS.
  - A failed gate is reported as "solves fewer", whatever R is.
  - A passing gate is reported as "the gate did not show it solves fewer", with the solved runs per arm.
  - The gate is weak. By simulation from each task's recorded solve rate, it fails in 14% to 19% of runs when the candidate truly solves a tenth fewer, and in 39% to 59% at a fifth fewer. With no harm it fails in under 2%.
- **Claim.**
  - "The change makes Shellmode cheaper on these AutomationBench tasks" is stated only if the comparison is a WIN on both models. One model's WIN is that model's result only.
  - It is a claim about the three parts together, on 8 tasks of one server whose results the view's rules were written against. It says nothing about another server's JSON.
  - Whether the change is merged is the maintainer's call. This run reports.
  - There is no multiplicity correction.
- **Several baselines.** Not applicable: one baseline.
- **Secondary (reported, no claim).**
  - Agent time and turns as per-task ratios, cost per solved run, solved runs per arm.
  - Mean tokens per run and arm: cache write, cache read, output.
  - Chars of bash results the model read, per run and arm.
  - `--json` tool calls per arm, and runs with a cut output per arm.
- **Manipulation check.** Computed by two scripts kept with the author's notes, outside the repo. What each counts is stated here.
  - Tool names called per arm: both call bash alone. Any other call is listed. Reported, no decision.
  - Among bash results of commands that call a `shellmode zapier` tool, the share whose text starts with `{`, per arm. Every recorded result of these tools is a JSON object, and the view of an object does not start with `{`. On main the share was 79% (Opus) and 75% (Sonnet) in the plain-schemas run. The replay puts the candidate's at 0% to 5%.
  - **Validity.** A model's experiment counts as a test of the change only if this share is under 20% in the candidate and over 50% on main. Otherwise that experiment is void: it is reported as void, with no verdict.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
- **Expected effect.** R about 0.86 to 0.89 on Opus and 0.90 to 0.925 on Sonnet. That is the replay in R's shape, widened by the reviewers' two estimates of the cut results.
  - The WIN line sits on the expected effect. Simulated under the replay's per-task ratios, with the A/A's noise and with noise resampled from recorded 5-rep runs, this rule gives a WIN on Opus in about 6 to 9 runs of 10 and on Sonnet in about 4 of 10, so on both in about 2 to 4 of 10. If the cut results take 1.7 points off Sonnet's saving, Sonnet's WIN falls to 1 or 2 runs of 10.
  - With no effect, the rule gives a WIN in under 1 run of 100 and a LOSS in about 1 of 100.
  - More reps would not make a WIN likelier on Sonnet, whose expected R is at or above the bar. What this run can show is whether the model still solves as much when it reads the view, and whether the live saving is near the replay's.
- **Noise floor.** A stated deviation from the template, which asks for an A/A on the same model: there is none on Opus, none at 5 reps and none on the plain build.
  - The A/A over the 8 AutomationBench tasks gave R = 0.932, p = 0.15, with a standard deviation of 0.13 in the per-task log ratios, at 3 reps on Sonnet and upstream's build.
  - Four earlier 5-rep A/Bs of small Shellmode changes on these tasks (`bench/results/ab-heldout-{opus,sonnet}-5-5-{server-commands,shorter-section}`) gave standard deviations of 0.050 and 0.080 on Opus and 0.075 and 0.101 on Sonnet, with R = 0.964, 1.051, 0.955 and 0.946. Those runs changed the code, so they bound the noise from above.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.
  - One look is allowed, because it reads no outcome: once candidate runs have finished, a script may read their bash results and print how many of the tool-call results start with `{`, as in the manipulation check. It reads no cost, status or grade.
  - If no view shows in the candidate's runs, both experiments are stopped as void and nothing is reported from them but that.

## Judge

AutomationBench tasks are graded by their rubric over the final world state. No run in this experiment is judged by a model.

We compare per-task medians as log ratios, not round means or raw dollar differences.
