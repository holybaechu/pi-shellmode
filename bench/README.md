# Benchmark

The benchmark runs the same coding tasks under different tool setups, called arms, and records each run's tokens, cost and success. The latest results are in [results/2026-12-03-report.md](results/2026-12-03-report.md), a test of the `declare` option is in [results/2026-12-04-declare-report.md](results/2026-12-04-declare-report.md), and a test of deferred tools is in [results/2026-12-04-deferred-report.md](results/2026-12-04-deferred-report.md).

## Run it

Pi finds the model and its credentials the way its CLI does, for example after a `/login`.

```sh
npm run bench -- --dry-run
npm run bench -- --model anthropic/claude-sonnet-5-5 --arms shellmode,codemode-only,default --catalog full --reps 5
npm run bench:report -- bench/results/<dir>
npm run bench:compare -- bench/results/<dir> shellmode codemode-only default
npm run bench:verify
```

- A dry run uses Pi's faux model. It solves each task with its reference solution through each arm's own tools, so it checks the arms, the services and the graders without API calls.
- `bench:compare` gives the first arm's cost ratio against each other arm: the geometric mean over tasks of the median cost ratio, with a p-value from shuffling runs within each task.
- `bench:verify` checks that each grader fails on the task's starting state and passes on its reference solution.

| Flag | Default | Meaning |
|---|---|---|
| `--model provider/id` | required | The model, as Pi names it |
| `--thinking level` | Pi's default | off, minimal, low, medium, high, xhigh or max |
| `--arms a,b` | all | Arms to run |
| `--tasks x,y` | all | Tasks to run |
| `--catalog C` | core | `core`: the five service tools. `full`: 35 more integration tools. |
| `--reps N` | 1 | Runs of every task and arm |
| `--concurrency K` | 1 | Runs at a time |
| `--timeout-min M` | 15 | Wall-clock limit per run |
| `--max-turns T` | 80 | Assistant turns per run |
| `--out dir` | `bench/results/<timestamp>` | Results dir |
| `--resume` | | With `--out`, run only the runs that are missing or errored |
| `--dry-run` | | Use Pi's faux model |

Runs go in task, rep, arm order, and the arm order rotates.

## Arms

| Arm | The model sees |
|---|---|
| `shellmode` | bash alone. `edit`, `write` and the services run through `tool`. |
| `codemode-only` | Pi's codemode alone. Its scripts call the other tools. |
| `default` | Pi's default tools (read, bash, edit, write) and the services |

`arms.ts` has more arms, for Shellmode's other options, PowerShell, Pi's `tool_search` alone or with Shellmode 0.1.0 and the current one, and long results spilled to files. On Windows, every arm runs bash from a script file, as Shellmode does, because Git Bash mangles long `-c` arguments.

## Tasks

The tasks run against [npm/node-semver](https://github.com/npm/node-semver) v7.7.3, vendored in `snapshot/semver`. Each task's `prompt.md`, written as an issue or a teammate's request, is the only message the model gets. A run is solved when the task's hidden grader passes, and with it upstream's tests, ported to `graders/regression.test.cjs`.

| Task | The work |
|---|---|
| `inc-dotted-preid` | Fix a bug in `SemVer#inc` |
| `truncate` | Add a function and its export |
| `require-extensions` | Add `.js` to 113 `require()` calls in 38 files |
| `xrange-segments` | Fix an edge case in range parsing |
| `ci-red` | Find a regression in a red CI log, and fix it |
| `issue-triage` | Triage twelve issue reports |
| `failing-tests` | Find a regression in a 15,103-line test run, and fix it |
| `options-param` | Rename a parameter in 16 modules |
| `issue-thread` | Implement the plan in a 228-comment issue thread, and close its duplicates |
| `calver-coerce` | Reproduce a CLI report, fix `coerce`, and reply |
| `empty-alternative` | Get main green without reverting the fix that broke it |
| `release-sweep` | Close the bugs main fixes, by running each report |
| `cli-inc-null` | Fix a CLI bug, and close its duplicates among seven reports |

The report marks the last seven as held out: they were written after Shellmode's first version.

## Services

Five tools stand in for a team's CI and issue tracker: `ci_list_runs`, `ci_get_log`, `issues_search`, `issues_get` and `issues_update`. A CI job passes or fails by running the fixture suite against the task's code, and a test job's log is about 3,000 lines. With `--catalog full`, every arm also carries the 35 tools of `catalog.ts`, so its tool list is as long as a configured agent's.

## Fairness

- Each run gets a fresh git checkout in a temp dir. Graders are copied in after the session, and reference solutions never are.
- No path, prompt, tool or output the model sees names the benchmark. `session.ts` checks every tool's metadata before each run.
- The shell's environment is scrubbed, and npm points at a dead registry, so the model cannot diff against the published package.

## What a run records

`bench/results/<dir>/` holds `config.json`, `runs.jsonl` with one line per run ([`record.ts`](record.ts)), and `report.md`. Session transcripts and diffs are written next to them and stay out of git.
