# Pre-registration: ab-dev-opus-5-5-shellmode-command

Copy this file, fill in every field, and commit it before `ab --yes`. `ab` stores a copy and its hash with the plan.

- **Question.** The candidate reaches every tool through one command, `shellmode <group> <tool>`: `shellmode zapier <tool> ...`, and `shellmode tools <tool> ...` for tools of no namespace. It also changes how flags are read. Does it keep the model calling tools by real names and cut the calls Shellmode refuses? Is cost and the solved rate no worse than with one command per MCP server (`zapier <tool> ...`)? The flag changes are:
  - A required flag left out gets its schema's default, else null when its schema accepts null.
  - A flag whose schema is one simple type or null takes that type.
- **Why we ask.**
  - The owner chose one command for every tool, named so no program clashes with it. That way no MCP server's name can clash with a command the shell has. That clash cost four review rounds and a shell-command inventory.
  - The last A/B's transcripts (`bench/results/ab-heldout-{opus,sonnet}-5-5-server-commands`) show refused calls for a missing required flag. Shellmode refused 244 and 230 Opus calls and 382 and 348 Sonnet calls.
  - Of the 75 required flags the model looked up, 71 accept null. Zapier marks nullable parameters, and parameters with defaults, as required.
  - The same transcripts show calls refused for a flag value that was not JSON: 75 and 112 on Sonnet, 0 and 0 on Opus. A nullable string such as `--title` was a JSON flag, so `--title cash` failed. `bench/wrong_names.py` reproduces all these counts.
- **Baseline.** feat/shellmode-command = 57cd4619f06e22964a2cbb1eedf8125942adbade, with Pi's default system prompt, set with `ab --baseline 57cd4619f06e22964a2cbb1eedf8125942adbade`.
- **Candidate.** 9ca16143ccdc84f50dec28efd47563f730a56c43, set with `ab --candidate 9ca16143ccdc84f50dec28efd47563f730a56c43`. The package differs from the baseline in these files:
  - **src/command.ts.**
    - The scope is a set of groups. `tools` holds the tools of no namespace. Each namespace is a group under its own name, or under Pi's name for it when its own is `tools` or another group's.
    - A group keeps its name for the session.
    - The parser takes `[--json] <group> [--json] <tool>`. A bare tool name or an unknown group is a usage error that lists the groups.
    - A required flag left out gets a copy of its schema's `default`, else null when its schema accepts null, else a missing-required error. Synopses and `--help` mark only the last kind required, and `--help` shows defaults.
    - A flag whose schema is one simple type, or that type or null, takes that type, and the value `null` sends null where the schema accepts it. Whether a schema accepts null now follows every keyword, `allOf` and local `$ref`.
    - Image parts of nested results print `[image N attached: <mime>]`. Other parts print as JSON.
  - **src/shims.ts (new), replacing bin/.** It writes `<name>` and `<name>.ps1` shims to a per-session directory. Nothing is handed to another program.
  - **src/images.ts (new).** It attaches up to 4 images and 20 MiB per shell call to the call's result, after the text.
  - **src/index.ts.**
    - Adds the `command` option, default `shellmode`, and the session's group registry.
    - Warns once at session start when a program of that name is on PATH.
    - Removes the shell-command inventory, its first-run wait and the per-namespace shim copies.
    - reachesTools follows the command's name.
  - **src/transport.ts.** findProgram is added for the warning, and the inventory is removed.
  - **Deleted.** src/namespaces.ts, src/powershell-commands.json, scripts/powershell-commands.mjs, bin/tool and bin/tool.ps1.
  - **docs, README and CHANGELOG.** Text only.
- **What the model sees in this setup.** From `dry` on finance-4012 (bench/jobs/dry-20261207-183855), where both arms PASS:
  - **Baseline.** The `mcp_servers` note says each server below is a shell command (`<server> --list`, `<server> <tool> --key value`, `<server> <tool> --help`) and lists `- zapier`. `tool --list` prints `zapier: 10 tools. zapier --list lists them`.
  - **Candidate.** The note says each server below is a group of the `shellmode` shell command (`shellmode <server> --list`, `shellmode <server> <tool> --key value`, `shellmode <server> <tool> --help`) and lists `- zapier`. `shellmode --list` prints `zapier: 10 tools. shellmode zapier --list lists them`.
  - **First request.** 3,008 chars in the baseline and 3,063 in the candidate, 55 more. In neither arm's captured request does the bash description carry a Shellmode section yet. It gains one when the server connects, as before.
  - **`zapier --list` on finance-4012's schemas.**
    - In the baseline, every flag is required and each nullable string is `<json>`, as in `gmail_find_email --query <str> --id <json> --label <json> --max_results <json> --include_spam_trash <json> --format <json>`.
    - In the candidate the same tool is `gmail_find_email [--query <str>] [--id <str>] [--label <str>] [--max_results <int>] [--include_spam_trash] [--format <str>]`. Left out, these send `query ""`, `max_results 10`, `include_spam_trash false` and `format "full"`, their defaults, and null for the rest.
    - Across the 10 tools only `gmail_send_email --to --subject --body` and `gmail_get_email_by_id --message_id` stay required.
- **Review.** An independent review of 6806fa5..9ca1614 by antigravity/gemini-4-neon (thought_level xhigh) gave two verdicts.
  - **READY to measure.**
    - Nothing passes through to another program.
    - On the 7 cached task schemas, 47 required parameters fill their declared default, 136 fill null, and 11 still error.
    - Every fill matches the Python tool's own default, with 0 mismatches.
    - 51 of 51 oracle calls and 28 of 28 minimal calls pass Pi's argument validation after the fill. Without it, 47 of 51 fail.
  - **NOT READY to merge.** The review lists three findings, none of which reaches this setup (Linux, bash only, every enum of these tasks shown in `--list` or its docstring):
    - `--help` drops enum and `const` choices.
    - The PATH warning gives false positives on Windows.
    - The README hero SVGs and a CONTRIBUTING line still show older commands.
  - The fixes come after this A/B, so it measures 9ca1614 as is.
- **Model.** claude-opus-5-5, Pi 1.7.0 defaults.
- **Split, sources and reps.** dev, AutomationBench only (`--split dev --sources automationbench`), with 5 reps per task and arm. That is 6 tasks and 60 runs. Tasks come from `bench/frozen.json` (sha256 2eb1e4faf8713b953f56912756e6722750db0618e807bec20ad5fe25b348f083).
  - No A/B has used these tasks, and no change was tuned on them.
  - Only AutomationBench sessions have an MCP server. In the other sources' sessions Shellmode reaches no tool, so they cannot show the change.
- **Concurrency.** This runs at the same time as ab-dev-sonnet-5-5-shellmode-command, 3 runs at once each and 6 on the machine.

## Decision

- **Wrong-name runs (guard).** As `bench/wrong_names.py` decides. It counts `command not found` for `tool`, `pi`, `shellmode` and `zapier`, and Shellmode's unknown-tool and unknown-group errors.
  - The test is pooled over both experiments, with 60 runs per arm in each and 120 per arm in all.
  - It is a one-sided Fisher exact test that the candidate has more such runs (the script's test with the arms swapped).
  - WORSE if p < 0.05.
- **Cost.** Per model, the usual statistic over the 6 tasks is R, the geometric mean of (median candidate cost / median baseline cost), with an exact two-sided paired sign-flip p.
  - LOSS if R ≥ 1.10 and p < 0.05. WIN if R ≤ 0.90 and p < 0.05. Otherwise no difference.
  - With 6 tasks the smallest p is 2/64 = 0.031, so p < 0.05 needs all 6 tasks to move the same way.
- **Solved gate.** Per model, as in `bench/preregistration.md`. It counts pairs of (task, rep) graded in both arms. It FAILS when the exact one-sided sign test gives p < 0.05 that the candidate solves fewer.
- **Refused calls (mechanism, no decision).** `bench/wrong_names.py` counts each arm's calls that Shellmode refused, with the mean per run:
  - those refused for a missing required flag;
  - those refused for a flag value that was not JSON.
- **Verdict.**
  - KEEP if wrong names are not WORSE, neither model's cost is a LOSS, and both gates pass.
  - Otherwise DROP. Report the counts, and the owner decides which part to back out.
- **Exclusions and reruns.** As in `bench/preregistration.md`.
  - The runner reruns limits, watchdog kills and infra errors.
  - After 3 errors a run is given up, excluded and listed.
  - An agent timeout counts as unsolved, with its cost.
  - Nothing else is rerun or dropped.
- **Expected effect.**
  - Wrong-name runs: 0 to 2 of 60 in each arm.
  - Missing-required refusals: about 6 per run in the baseline, as on the held-out tasks. Near 0 in the candidate, from the four flags that stay required.
  - Not-JSON refusals: near 0 in both arms on Opus. Opus rarely hit them before.
  - Cost: R about 0.93 (0.85 to 1.00). A refused call costs a retry, often a turn, in a run of about 10 turns.
  - Gates pass.
- **Caveats.**
  - One candidate carries several changes, so the A/B judges them together. The two refused-call counts and the wrong-name count attribute the mechanisms.
  - The fill sends a tool's declared default where the baseline made the model type a value. A model that typed a value other than the default gets different tool behavior. The solved gate covers that.
  - AutomationBench tools return no images, so the image change is not exercised here. Tests cover it.
  - The null and flag-type ideas came from the held-out tasks' transcripts. These dev tasks were not read for them.
- **Noise floor.** Sonnet held-out A/A (`bench/results/aa-heldout-sonnet-5-5-20261206`): AutomationBench per-task log ratio sd 0.13. There is no Opus A/A, so the Sonnet one stands in. This is a stated deviation.
- **Stop rule.** Run every planned run once to a final outcome or give-up. No peeking, no early stop, no added reps.

## Judge

None. AutomationBench grades each run with its own checks.
