# Pre-registration: ab-heldout-{sonnet,opus}-5-5-plain-schemas

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** On the held-out AutomationBench tasks built with plain tool schemas, does Pi with Shellmode cost less than stock Pi, both with the task's tools reached through codemode scripts and with them declared to the model, without solving fewer?
- **Why we ask.**
  - In the A/B/C (`bench/results/ab-heldout-{sonnet,opus}-5-5-codemode-default`), Shellmode cost less than Pi's default on the 8 AutomationBench tasks: R = 0.816 on Opus (p = 0.0078) and 0.708 on Sonnet (p = 0.0156). That was a per-source number, reported there as secondary.
  - Two things about that comparison may explain part of the gap:
    - Upstream's tool schemas mark every parameter required, 513 of 513 over these 8 tasks, even one with a default. Pi checks a call's arguments against the schema before it sends the call. In the A/B/C's stock runs Pi refused 855 arguments, and 853 of them were nullable or had a default. Shellmode fills those in by itself. A conventional MCP server marks 38 of the 513 required.
    - Stock Pi ran only with Pi's default MCP exposure, `codemode`, where the model reaches a server's tools from scripts. It never ran with the tools declared to the model.
  - So the gap may be smaller on a conventional server, or against direct tools. This run measures both.
- **Arms.** There is one experiment per model, with three arms each. They are set with `ab --candidate f77f8e021c1ff1d2d915799dd149aaac96a4b79a --baseline default=pi:default direct=pi:direct --tool-schemas plain --sources automationbench`.
  - **candidate.** Shellmode at origin/main = f77f8e021c1ff1d2d915799dd149aaac96a4b79a on Pi 1.7.0, packed as npm would publish it. The model sees bash alone and calls the task's tools as `shellmode zapier <tool> --flags`.
  - **default.** Pi 1.7.0 with no extension and no settings.json. Pi turns its `codemode` tool on from mcp.json, so the model sees read, bash, edit, write and codemode, and reaches zapier from scripts.
  - **direct.** The same, with `"exposure": "direct"` on the zapier server in mcp.json. The model sees read, bash, edit, write and each zapier tool, declared like a built-in one. Pi turns `codemode` on only for a server reached through it, so this arm has no codemode tool.
- **Tool schemas.** `--tool-schemas plain` runs a second build of the same frozen tasks (`bench/automationbench/cache/tasks-plain/`).
  - Each tool's `required` list keeps only the parameters with no default in the tool's Python signature. Nothing else differs: the world, the rubric, the server, every other file, and each parameter's type and description are upstream's.
  - Over the 8 held-out tasks, upstream marks 513 of 513 parameters required and the plain build 38.
  - The task server calls `tool(**args)` without validating, so a parameter left out gets its Python default. `generate.py check` replays each task's reference calls three ways, as recorded, with every default sent and with every default left out, and all three grade the same on all 24 generated tasks.
  - Two things differ from what a pydantic server would publish: an optional parameter with a null type does not print `"default": null`, and each schema keeps `additionalProperties: false`. Neither stops a model from leaving a parameter out.
  - `ab` refuses a plain build that requires other parameters than those, or that differs from the frozen task in anything else.
  - The plain build changes Shellmode's arm too: `shellmode zapier --list` marks fewer flags required, and Shellmode fills in fewer.
- **What differs between arms beyond how the tools are reached.**
  - Shellmode hides read, edit and write, so its model gets bash alone. Both stock arms declare all four.
  - Shellmode cuts each shell call's output over 10 KiB or 256 lines to its start and end, and saves the full output to a file. Its calls can pipe a tool's result through `jq` or `python3` before the model reads it.
  - Default's codemode scripts get each tool's result whole and can filter it too. A script's own output has a limit of 10,000 tokens.
  - Direct's model reads each tool's result as the server returned it. Pi cuts a result over 20 KiB to its start and end and saves the full text to a file. The model cannot filter a result before reading it.
  - Shellmode's section, with the `shellmode` usage and the zapier group, reaches the model from the second request on.
- **Harness.** Branch bench/four-runs at de59c655fd1e7fc3fb34580a83b35aab6def8ed7.
  - It adds the `pi:direct` preset and `--tool-schemas`, and a per-source table to the report.
  - Every other arm's files in the container are byte-identical to origin/main's.
  - The run goes from its own worktree, so no other checkout's branch switch can reach it.
- **Dry run.** `dry --baseline default=pi:default direct=pi:direct --tool-schemas plain` on the 8 tasks, with no model calls (bench/jobs/dry-20261209-114101). The dry candidate is the working tree, which packs to the same package as origin/main.
  - All 24 agent jobs PASS. No telltale hits and no token in any capture.
  - Declared tools, besides Pi's placeholder:
    - Shellmode: bash.
    - default: read, bash, edit, write and codemode.
    - direct: read, bash, edit, write and every zapier tool of the task, 5 to 14 of them.
  - The direct arm's declared schemas mark 38 of 513 parameters required: 3 of 37, 3 of 50, 18 of 66, 3 of 67, 0 of 41, 5 of 74, 2 of 80 and 4 of 98.
  - First request, system prompt plus tools JSON, in chars:

    | task | Shellmode | default | direct |
    |---|---|---|---|
    | finance-4035 | 3,063 | 8,254 | 12,308 |
    | finance-4060 | 3,063 | 8,254 | 14,162 |
    | operations-1263 | 3,063 | 8,254 | 16,882 |
    | operations-1398 | 3,063 | 8,254 | 16,908 |
    | sales-503 | 3,063 | 8,254 | 13,119 |
    | support-1423 | 3,063 | 8,254 | 18,194 |
    | support-1481 | 3,063 | 8,254 | 18,861 |
    | support-1580 | 3,063 | 8,254 | 21,402 |

  - Shellmode's and default's first requests do not hold the tools' schemas. Shellmode's model reads them from `shellmode zapier --list` and default's from codemode scripts, both in later requests.
  - That run was on f41d860. The harness commit differs from it only in checks `ab` and `dry` make before a run. On the harness commit, finance-4060 and support-1580 PASS again in all three arms with the same sizes (bench/jobs/dry-20261209-115557).
  - Both the working tree and f77f8e0 pack to `pi-shellmode-df2870c9bbecbdff.tar`.
- **Review.** The harness change was reviewed twice before this commit.
  - A panel of three reviewers, each finding checked by a second one, found no blocker. Its four real findings are fixed in 4627ff5.
  - An independent review by antigravity/gemini-4-neon (thought_level xhigh) of 4627ff5 gave READY. It verified:
    - `pi:direct` differs from `pi:default` only by `"exposure": "direct"` in mcp.json, and no other arm's files change against origin/main;
    - the plain `required` lists equal what pydantic would publish for all 63 tools of the 24 generated tasks, and the parameter types do not differ;
    - none of the frozen tasks' 175 reference calls is refused by Pi's argument check on the plain build, and 161 of them are on upstream's;
    - sending each default and leaving it out give the same world state on all 14 frozen tasks;
    - all 19 committed reports regenerate byte for byte.
  - Its findings are fixed in f3fe1a1: `ab` now refuses a plain build that does not require exactly the parameters upstream's schema gives no default, and `dry` fails a direct arm that declares a tool of no task server.
- **Model.** There are two experiments, on claude-sonnet-5-5 and claude-opus-5-5. Every arm runs with Pi 1.7.0 defaults (thinking medium).
- **Split and reps.** The held-out split, AutomationBench only: 8 tasks, 3 reps per task and arm. That is 72 runs per model, 144 in all. Tasks come from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
  - 3 reps, not the 5 a `shellmode` change registers: this run compares setups that were measured at 3 reps, and it is not a change to Shellmode.
- **Selection caveat.** These tasks do not favor the arms equally.
  - `frozen.json` was picked from Sonnet 5.5 calibration runs of Shellmode (cb96996), on upstream's schemas. It kept tasks Shellmode solved within each source's time caps, ranked by Shellmode's solve rate.
  - Earlier Shellmode changes were kept or dropped by A/Bs on this held-out split.
  - Neither touches the stock arms. Both may favor Shellmode on the solved gate and on timeouts.
  - Any claim from this run carries this caveat.
- **Run order.** Within a (task, rep) the three arms start one after another, with the first arm rotating.
- **Concurrency.** Both experiments run at the same time, 3 runs at once each and 6 on the machine, as on 2026-12-08. This is a stated deviation from the bench's limit of 3.
- **Cost.** About $17 at the A/B/C's recorded cost per AutomationBench run: about $11.5 on Opus and $5.5 on Sonnet. The direct arm has no recorded cost and is counted as default's.

## Decision

Each comparison pairs the candidate with one baseline arm: candidate against default and candidate against direct, on each model. That makes 4 comparisons.

- **Primary statistic.** Per comparison, R = geometric mean over tasks of (median candidate cost / median baseline cost). The p-value is from a two-sided paired sign-flip test on the per-task log ratios, exact over the 256 sign patterns of 8 tasks.
- **Rule per comparison.**
  - WIN if R ≤ 0.90 and p < 0.05.
  - LOSS if R ≥ 1.10 and p < 0.05.
  - Otherwise no difference.
- **Sources.** Primary: automationbench. Guard: none. Left out: shellbench and swe-rebench.
  - The plain build exists only for AutomationBench, and only its tasks have an MCP server. On a task with no MCP server, `--tool-schemas plain` picks the same task dir and `pi:direct` writes the same files as `pi:default`. So on those 16 tasks this run would repeat the A/B/C's candidate against default, and its direct arm would be default again.
  - The rule applies to R over the 8 AutomationBench tasks and the solved gate to their 24 (task, rep) pairs.
- **Solved gate per comparison.** As in `bench/preregistration.md`.
  - Pair each (task, rep) graded in both arms.
  - The gate FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
  - A WIN that fails the gate is reported as a LOSS.
- **Claim.**
  - "With conventional tool schemas, Shellmode costs less than Pi's default on MCP tool tasks" is stated only if candidate against default is a WIN on both models, with the selection caveat. The same holds for "than Pi with the tools declared directly" and candidate against direct.
  - One model's WIN is reported as that model's result only.
  - No difference on both models is reported as: on a conventional server the gap is not shown. It is not reported as "no gap".
  - There is no other multiplicity correction.
- **Secondary (reported, no claim).** For each comparison and model:
  - This run's R beside the A/B/C's AutomationBench R on upstream's schemas. They ran on different days with different harness commits, so the difference between them is a description, not a test.
  - Agent time and turns as per-task ratios, and cost per solved run.
  - Solved runs per arm.
- **Manipulation check (reported, no decision).** From each run's trajectory:
  - The tool names the model called, per arm. Shellmode runs call bash alone. Default runs call only read, bash, edit, write and codemode. Direct runs call only read, bash, edit, write and `mcp__zapier__` tools. Any run outside its arm's set is listed.
  - The arguments Pi refused before a call, per arm, counted as in the A/B/C. With plain schemas the stock arms should lose nearly all of the 853.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
  - The runner reruns limits, watchdog kills and infra errors on its own. After 3 errors a run is given up, then excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - A task without a graded run with a recorded cost in both arms of a comparison drops out of that comparison's R. Its runs still count in that comparison's gate.
  - Nothing else is rerun or dropped.
- **Expected effect.**
  - Against default: R about 0.85 on Opus and 0.81 on Sonnet. These come from the A/B/C's stock runs re-priced with every turn that held a refused call removed. The refusals are the only cause this run removes, and Shellmode's smaller first request and one-command calls stay.
  - Against direct: R about 0.85 on both models, with low confidence. A re-pricing of the A/B/C's stock runs as direct calls gave 0.75 to 0.86 with a cold cache and 0.89 to 1.04 with a warm one. Direct calls need no script, but every request carries each tool's schema.
  - If upstream's schemas explained the whole gap, R against default would be near 1.
- **Noise floor.** Held-out on Sonnet 5.5, from the A/A run in `bench/results/aa-heldout-sonnet-5-5-20261206`: both arms cb96996, 3 reps.
  - Over the 8 AutomationBench tasks: R = 0.932, p = 0.15, and the gate passed.
  - Their per-task log ratios have a standard deviation of 0.13.
  - So over 8 tasks a true R of 0.90 will often read as no difference. This run can show a gap like the A/B/C's, and it can fail to show a smaller one.
  - There is no A/A on Opus or on the plain build.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

AutomationBench tasks are graded by their rubric over the final world state. No run in this experiment is judged by a model.

We compare per-task medians as log ratios, not round means or raw dollar differences.
