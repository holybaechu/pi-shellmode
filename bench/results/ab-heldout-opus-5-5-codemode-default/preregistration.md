# Pre-registration: ab-heldout-{sonnet,opus}-5-5-codemode-default

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** On the held-out tasks, does Pi with Shellmode cost less than Pi with codemode in its `only` mode, and less than Pi as installed, without solving fewer?
- **Why we ask.** The last three-way measurement was the 2026-12-03 run on the old in-process bench. That was before Shellmode became one `shellmode <group> <tool>` command and before the Harbor tasks. Its setups also differed: its default arm had 40 tools declared directly and no codemode. The README makes no cost claim now.
- **Arms.** There is one experiment per model, with three arms each. They are set with `ab --candidate c55632d8f5a21f0eee204cf3ad2bd2e9e379454a --baseline codemode=pi:codemode default=pi:default`.
  - **candidate.** Shellmode at main = c55632d8f5a21f0eee204cf3ad2bd2e9e379454a on Pi 1.7.0. It is packed as npm would publish it and unpacked into ~/.pi/agent/extensions.
  - **codemode.** Pi 1.7.0 with no extension. `~/.pi/agent/settings.json` is `{"defaultTools": ["+codemode"], "codemode": {"mode": "only"}}`. The model sees the `codemode` tool alone and reaches bash, read, edit, write and MCP tools from scripts.
  - **default.** Pi 1.7.0 with no extension and no settings.json, which is what a user has after install. The model sees read, bash, edit and write. When the task has an MCP server, Pi also turns codemode on from mcp.json in its default `on` mode. So AutomationBench runs see codemode too and reach zapier from scripts.
  - **Why `only` and not `on`.** `{"defaultTools": ["+codemode"]}` alone gives `on`. On AutomationBench that is exactly the default arm. On the other 16 tasks it would only add the codemode tool next to Pi's four. `only` is a setup distinct from default, and it is the one-tool counterpart to Shellmode's bash alone. So every claim from this run names it as "codemode (only mode)". Pi's `on` mode is measured only where default runs it, on AutomationBench.
- **Harness.** Branch feat/bench-stock-pi-arms at 1f0cdeedcf4d46e17e5fa534b98e16c824452fb8 adds the stock arms.
  - A stock arm installs Pi 1.7.0 with no extension. `pi:codemode` writes the settings.json above, and `pi:default` writes none.
  - A Shellmode arm is set up as in earlier A/Bs.
  - Tests pin the one-baseline run order and arm naming. The one-baseline report text reproduces all 15 committed reports byte for byte.
  - An independent review by antigravity/gemini-4-neon (thought_level xhigh) of 2e954ee and this draft gave NOT READY. Its findings were fixed before the commit:
    - dry did not show that codemode scripts reach the MCP server. It now does, see below.
    - The code and this draft called `only` codemode's cheapest mode, which nothing here measured.
    - The draft left out the selection caveat, the output cap and the power risk. They are now below.
  - The reviewer confirmed:
    - Each arm's files in the container.
    - No leaks between runs.
    - No `bench/telltale.py` hits in any captured request or probe.
    - Arm order balanced: each arm starts first 24 times, 8 times per rep and per source.
    - Old experiments resume and report unchanged.
- **What differs between arms beyond the declared tools.**
  - Shellmode cuts each shell call's output over 10 KiB or 256 lines to its head and tail, and saves the full output to a file. Pi's own bash tool cuts at 2,000 lines or 50 KB, in the default arm and inside codemode's scripts. Codemode's script output has its own `max_output_tokens` limit of 10,000 by default. On long test logs the cap alone can lower Shellmode's cost.
  - In SWE-rebench and ShellBench sessions there is no MCP server. Shellmode's model gets bash alone with Pi's bash description and no Shellmode section, since no tool is left for `shellmode` to call.
  - AutomationBench sessions have one MCP server, zapier. Shellmode's model calls its tools as `shellmode zapier <tool> --flags`, and the section reaches the model from the second request on.
- **Dry run.** `dry --baseline codemode=pi:codemode default=pi:default`, with no model calls:
  - All 12 agent jobs and the judge PASS on 2e954ee (bench/jobs/dry-20261208-095255).
  - After the review fix, finance-4060 and 79115d-make-text-note PASS again (bench/jobs/dry-20261208-102115).
  - Declared tools, besides Pi's placeholder:
    - Shellmode: bash on every task.
    - codemode: codemode on every task.
    - default: read, bash, edit and write, plus codemode on finance-4060, the MCP task.
  - On finance-4060 both stock arms' probes ran as codemode scripts. Their `ALL_TOOLS`, which waits for the servers to connect, listed all 6 `mcp__zapier__` tools. Shellmode's `shellmode --list` listed `zapier (6 tools)`.
  - First request, system prompt plus tools JSON, in chars:

    | task | Shellmode | codemode | default |
    |---|---|---|---|
    | swe-rebench:teng-lin__notebooklm-py-826 | 5,725 | 10,078 | 8,892 |
    | shellbench:79115d-make-text-note | 2,746 | 7,099 | 5,913 |
    | automationbench:finance-4060 | 3,063 | 7,264 | 8,254 |

    On finance-4060, Pi adds Shellmode's bash description with the section, about 630 chars more, to the messages of the second request.
- **Model.** There are two experiments, on claude-sonnet-5-5 and claude-opus-5-5. Every arm runs with Pi 1.7.0 defaults (thinking medium).
- **Split and reps.** The held-out split, all three sources: 8 SWE-rebench, 8 ShellBench and 8 AutomationBench tasks, 3 reps per task and arm. That is 216 runs per model, 432 in all. Tasks come from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
- **Selection caveat.** These tasks do not favor the arms equally.
  - `frozen.json` was picked from Sonnet 5.5 calibration runs of Shellmode (cb96996). It kept tasks Shellmode solved within each source's time caps, ranked by Shellmode's solve rate.
  - Earlier Shellmode changes were kept or dropped by A/Bs on this held-out split.
  - Neither touches the stock arms. Both may favor Shellmode on the solved gate and on timeouts.
  - No arm was designed from held-out trajectories.
  - Any claim from this run carries this caveat.
- **Run order.** Within a (task, rep) the three arms start one after another, with the first arm rotating.
- **Concurrency.** Both experiments run at the same time, 3 runs at once each and 6 on the machine, as on 2026-12-07. This is a stated deviation from the bench's limit of 3.

## Decision

Each comparison pairs the candidate with one baseline arm: candidate vs codemode and candidate vs default, on each model. That makes 4 comparisons.

- **Primary statistic.** Per comparison, R = geometric mean over tasks of (median candidate cost / median baseline cost). The p-value is from a two-sided paired sign-flip test on the per-task log ratios. With 24 tasks, more than the 20 an exact test covers, it uses 50,000 seeded random flips.
- **Rule per comparison.**
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
- **Solved gate per comparison.** As in `bench/preregistration.md`.
  - Pair each (task, rep) graded in both arms.
  - The gate FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
  - A WIN that fails the gate is reported as a LOSS.
- **Claim.** "Shellmode costs less than codemode (only mode)" or "than Pi's default" is stated only if that comparison is a WIN on both models, with the selection caveat. One model's WIN is reported as that model's result only. There is no other multiplicity correction.
- **Secondary (reported, no claim).** For each comparison and model:
  - R per source: SWE-rebench, ShellBench, AutomationBench.
  - Solved runs per arm and source.
  - These exist so a pooled result near a threshold is not sliced after the fact. A per-source result is never stated as a win.
- **Manipulation check (reported, no decision).** From each run's trajectory, the tool names the model called, per arm.
  - Shellmode runs call bash alone.
  - Codemode runs call codemode alone.
  - Default runs call only read, bash, edit, write, and codemode where Pi adds it.
  - Any run outside its arm's set is listed.
- **Mechanism counts (reported, no decision).** Per arm and source:
  - turns;
  - output tokens;
  - runs where Shellmode's output cap cut a call;
  - discovery calls: codemode scripts using `searchTools`, `describeTool`, `describeNamespace` or `ALL_TOOLS`, and Shellmode calls of `--list` or `--help`.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
  - The runner reruns limits, watchdog kills and infra errors on its own. After 3 errors a run is given up, then excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - A task without a graded run with a recorded cost in both arms of a comparison drops out of that comparison's R. Its runs still count in that comparison's gate.
  - Nothing else is rerun or dropped.
- **Expected effect.** These are low-confidence guesses. The 2026-12-03 run had different tasks and setups.
  - Vs codemode (only mode): R about 0.85 on both models. Every shell command goes through a script, and the first request is 4,200 to 4,400 chars bigger.
  - Vs default: R about 0.88.
    - About 0.95 on SWE-rebench and ShellBench. There the differences are the declared tools and the output cap. Declaring edit and write cost the same on 2026-12-04.
    - About 0.75 on AutomationBench, where default reaches zapier through codemode.
  - Gates pass on all 4 comparisons.
- **Power.** SWE-rebench's spread dominates the 24-task mean (A/A sd 0.44 against 0.13 and 0.07). The reviewer simulated the rule with 10,000 draws from the A/A sds. If the true effects are the guesses above:
  - vs default: a WIN on one model has about a 55% chance, on both models about 30%;
  - vs codemode: about 78% and 61%.
  So "no difference" against default is a likely outcome even if Shellmode is about 12% cheaper. The per-source secondary shows where any gap sits.
- **Noise floor.** From the Sonnet held-out A/A (`bench/results/aa-heldout-sonnet-5-5-20261206`):
  - R 1.062, p 0.34;
  - per-task log ratio sd 0.277: SWE-rebench 0.44, AutomationBench 0.13, ShellBench 0.07.
  There is no Opus A/A, so the Sonnet one stands in. This is a stated deviation.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

As in `bench/preregistration.md`. claude-sonnet-5-5 at thinking high, in plain Pi 1.7.0, judges ShellBench runs, the same for every arm. Judge cost is recorded separately and never enters R.
