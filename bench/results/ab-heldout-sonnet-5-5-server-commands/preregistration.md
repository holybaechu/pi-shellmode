# Pre-registration: ab-heldout-sonnet-5-5-server-commands

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** With shell-only edits, does making each MCP server its own shell command (`zapier <tool> ...` in place of `tool mcp__zapier__<tool> ...`) stop the model from calling tools by names that do not exist, without raising cost or lowering the solved rate?
- **Why we ask.** In 7 of 48 shell-only-edit AutomationBench runs on held-out tasks the model used a wrong name, and in 0 of 96 runs on main. Sonnet ran `tool mcp__zapier --help` (`bench/results/ab-heldout-sonnet-5-5-shell-edits`, support-1423, 3 of 3 reps). Opus ran `tool google_drive_find_multiple_files` and similar (`bench/results/ab-heldout-opus-5-5-shell-edits-prompt`, 4 runs over 3 tasks). Both read the server as a group of commands. `bench/wrong_names.py` reproduces these counts.
- **Baseline.** shell-edits = 5f0e7307b71e404b00581ebc3d698cbea1db0b1b, with Pi's default system prompt, set with `ab --baseline 5f0e7307b71e404b00581ebc3d698cbea1db0b1b`
- **Candidate.** a6d7b3678698c50f03cc218ac054caac732d84b4, set with `ab --candidate a6d7b3678698c50f03cc218ac054caac732d84b4`. The package differs from the baseline by:
  - bin/tool, bin/tool.ps1: the shim passes its own file name to the dispatcher as the command. Each server's command is a copy of both shims.
  - src/namespaces.ts (new): names each namespace's command, its alias (`zapier`) or `mcp-<server>` when that would shadow a command the shell has, and writes the copies to a per-session directory first on PATH.
  - src/command.ts: parsing, `--list`, `--help` and calls run over a command's tools by their own names. `tool` no longer reaches namespaced tools, and `tool --list` ends with one line per command. The shell description and the `mcp_servers` note teach the commands.
  - src/index.ts, src/transport.ts, src/dispatcher.mjs, src/protocol.mjs, src/bridge.ts: when commands are named, the probe of each shell's existing commands, PATH, and the command name through the bridge.
  - docs, README, CHANGELOG: text only.
- **What the model sees in this setup.** From `dry` (bench/jobs/dry-20261207-091608 and the rerun at a6d7b36), on AutomationBench with one codemode server:
  - Baseline: the `mcp_servers` note says the tools run through `tool` (`tool --list`, `tool <name> --key value`, `tool <name> --help`) and lists `- mcp__zapier`. Once the server connects, the bash description gains the `tool` section, ending `- mcp__zapier (6 tools)`.
  - Candidate: the note says each server is a shell command (`<server> --list`, `<server> <tool> --key value`, `<server> <tool> --help`) and lists `- zapier`. Once the server connects, the bash description gains a section that teaches `<command> <tool>` and ends `Commands:` and `- zapier (6 tools)`.
  - In both arms the bash description changes once, when the server connects, so both pay the same prompt-cache rewrite.
- **Review.** An independent review (Gemini 4 Neon) found robustness bugs outside this setup: name collisions, case-insensitive file systems, `dash` shells, direct-exposure servers and hyphenated server names. Their fixes come after this run and must leave the text above unchanged; `dry` will check that.
- **Model.** claude-sonnet-5-5, Pi 1.7.0 defaults
- **Split, sources and reps.** heldout, AutomationBench only (`--sources automationbench`), 5 reps per task and arm: 8 tasks, 80 runs. Tasks from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083). Only AutomationBench sessions have an MCP server, so the other sources cannot show the change. Five reps rather than three, because the primary outcome is a rate of about 1 in 7 runs.
- **Concurrency.** Runs at the same time as ab-heldout-opus-5-5-server-commands, 3 runs at once each, 6 on the machine, as on 2026-12-06.

## Decision

- **Primary outcome: wrong-name runs.** A run counts when any of its shell calls names a tool that does not exist, as `bench/wrong_names.py` decides: Shellmode's `unknown tool "<name>"`, or the shell's `command not found` or `is not recognized` for a word with an underscore or starting with `mcp`. Pooled over both experiments (Opus and Sonnet, 40 runs per arm in each, 80 per arm in all), one-sided Fisher exact test that the candidate has fewer such runs. FIXED if p < 0.05.
- **Cost.** Per model, the usual statistic over the 8 tasks: R = geometric mean of (median candidate cost / median baseline cost), two-sided paired sign-flip p, exact. LOSS if R ≥ 1.10 and p < 0.05; WIN if R ≤ 0.90 and p < 0.05; otherwise no difference.
- **Solved gate.** Per model, as in `bench/preregistration.md`: pairs of (task, rep) graded in both arms; FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
- **Verdict.**
  - KEEP if FIXED, neither model's cost is a LOSS, and both gates pass.
  - DROP if either model's cost is a LOSS, a gate fails, or the candidate has more wrong-name runs than the baseline.
  - Otherwise no evidence on the error rate: report the counts and decide on design grounds.
- **Exclusions and reruns.** As in `bench/preregistration.md`: the runner reruns limits, watchdog kills and infra errors; after 3 errors a run is given up, excluded and listed. An agent timeout counts as unsolved, with its cost. Nothing else is rerun or dropped.
- **Expected effect.**
  - Wrong-name runs: candidate 0 to 2 of 80, baseline 5 to 15 of 80 (Sonnet 3 of 24 in this setup; Opus 4 of 24 with the since-dropped short prompt, untested with Pi's prompt).
  - Cost: R about 0.99 (0.93 to 1.05) on both models, no difference. A wrong name costs one turn of about 10 in roughly 1 run in 7.
  - Gates pass.
- **Caveat.** The held-out AutomationBench tasks are where the wrong names were seen, so this run checks the fix on the tasks that suggested it. The change is structural (how the server is named) and not tuned to them. The 6 dev AutomationBench tasks stay unused for a later check.
- **Noise floor.** Sonnet held-out A/A (`bench/results/aa-heldout-sonnet-5-5-20261206`): AutomationBench per-task log ratio sd 0.13. No Opus A/A; the Sonnet one stands in, a stated deviation.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

None: AutomationBench grades each run with its own checks.
