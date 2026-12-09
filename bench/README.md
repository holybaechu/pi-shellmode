# Bench

Does a Shellmode change make Pi cheaper on real tasks without solving fewer of them? Each run pairs the working tree against a git ref on the same tasks, through [Harbor](https://harborframework.com/docs).

## Prerequisites

- Docker, git with LFS, and [uv](https://docs.astral.sh/uv/). `mise install` at the repo root installs uv.
- A Claude subscription token (`sk-ant-oat…`) in `~/.config/shellmode-bench/anthropic-token`, readable only by you. Set `SHELLMODE_BENCH_TOKEN_FILE` to use another path.

Run every command from the repo root as `uv run --project bench python bench/cli.py <command>`:

```sh
fetch                                   # ShellBench and AutomationBench task dirs
oracle swe-rebench                      # each task's reference solution passes (no model calls)
oracle shellbench                       # the judge is off, so this checks only that each reference solution runs
oracle automationbench
oracle terminal-bench
dry                                     # each arm against a local stub with a fake token, and each arm's first-request size (no model calls); --baseline as in ab
calibrate --model claude-sonnet-5-5     # prints the run count and time; add --yes to start
calibrate ... --tasks <source:name>... --reps 3   # more runs of tasks one run left unsolved
status                                  # done, errored, remaining, paused
freeze <calibration>...                 # keeps each source's quota in suite.toml, most reliably solved first, in frozen.json
rejudge                                 # judges 10 saved ShellBench runs again and prints the flip rate
ab --baseline <spec> --model claude-sonnet-5-5 --split dev --prereg <file> --yes   # a spec is a git ref, pi:default, pi:codemode or pi:direct (stock Pi); --candidate <spec>; default the working tree
ab --baseline codemode=pi:codemode default=pi:default ...   # several baselines, each named; the report compares the candidate with each
ab ... --tool-schemas plain             # AutomationBench tasks with plain tool schemas; dry takes it too
report --out <name>                     # runs.jsonl and report.md, copied to bench/results/<name>
```

`pi:default` and `pi:codemode` reach a task's MCP tools through codemode scripts, Pi's default. `pi:direct` declares each one to the model. Pi turns its `codemode` tool on only for a server reached through it, so `pi:direct` has `read`, `bash`, `edit`, `write` and the MCP tools, and no `codemode`.

To run calibrate, freeze and an A/A run one after another while you are away, write the steps to a file and start a chain. Each step is `{"argv": [cli args], "exp": its --name or null}`, and paths in `argv` are relative to `bench/`. Run the second line again after a crash or a reboot; it is safe to run twice:

```sh
chain <name> --steps <file>             # checks every step, then runs them in the background
chain <name>                            # picks up where it stopped
chain <name> --status
```

`calibrate` and `ab` run in the background and survive closing the terminal. A usage or rate limit pauses the queue until the limit resets, then the runs pick up again. To pick up after a crash, a reboot or `stop`, run this; it is safe to run twice:

```sh
uv run --project bench python bench/cli.py resume
```

Tests: `uv run --project bench pytest bench`.

## AutomationBench tool schemas

Upstream's schemas mark every parameter required, even one with a default. `fetch` also builds each task with plain schemas, which require only the parameters with no default, as a FastMCP server would. The world, rubric and server stay the same, and a call that leaves a parameter out gets its default. `--tool-schemas plain` runs that build of the same frozen tasks. `ab` refuses a plain build that requires other parameters than those, or that differs from the frozen task in anything else. The plan records the choice, the report header names it, and each AutomationBench row of `runs.jsonl` carries it.

## Rules

- Pre-register first: copy `preregistration.md`, fill it in, commit it, then run `ab`.
- A win counts only on the held-out split. Dev runs are for iterating.
- The report judges all tasks, then each source alone. The pre-registration names the source the rule applies to and the ones that only guard against harm. By default all are primary, so every task counts. A change only a `shellmode` call can reach registers AutomationBench as primary, since only its tasks call it.
- At most 3 tasks run at once.
- Sonnet 5.5 for everyday decisions, Opus 5.5 before a release.
- No paid run without the owner's go-ahead.
- Commit only `runs.jsonl`, `report.md` and the filled-in pre-registration for each experiment.

## Environment

Before Pi installs, every arm's container gets `python3` and `jq`, as a user's machine would have them, and `dry` checks both run. Results recorded before this change ran without them in some task images.
