# Plan: deferred tools, 2026-12-04

Written before the first run.

- **Question.** Pi's MCP extension registers MCP tools as `deferred`, lists their servers in an `mcp_servers` prompt section, and activates `codemode` by default or `tool_search` at `deferred` exposure. In those setups, does the new Shellmode find and use the tools, and what does it cost against Shellmode 0.1.0 and against Shellmode with every tool `direct`?
- **Arms.** Every service is `deferred` and an emulated `mcp_servers` section lists their namespaces, except in `shellmode`.
  - `shellmode-deferred`: this branch, with `tool_search` active. Shellmode hides it, and the model would see the same requests with `codemode` active, as test/mcp.test.ts checks.
  - `shellmode-0.1.0-deferred`: Shellmode as released in commit 2a18d4d, with `tool_search` active.
  - `shellmode-0.1.0-codemode`: the same release with `codemode` active, Pi's default.
  - `shellmode`: this branch with every service `direct`, as in earlier benchmarks.
- **Tasks and models.** The seven held-out tasks (`failing-tests`, `options-param`, `issue-thread`, `calver-coerce`, `empty-alternative`, `release-sweep`, `cli-inc-null`) with `--catalog full`. Claude Opus 5.5 and Claude Sonnet 5.5 at Pi's default thinking level, 5 runs per task and arm: 280 runs, 3 at a time per model.
- **Analysis.** `npm run bench:compare -- <dir> shellmode-deferred shellmode-0.1.0-deferred shellmode-0.1.0-codemode shellmode`, once per model. Per arm, also the runs that called a service tool, `tool --list`, `tool_search` and `codemode`.
- **Decision.**
  - Keep the new handling if, on both models and against both 0.1.0 arms, it solves no fewer runs than that arm minus one, and its cost ratio against it is at most 1.05.
  - Against `shellmode`, the ratio is reported, not gated. If it is above 1.15 with p < 0.05 on both models, the next step is to test naming each namespace's tools in the description (about 700 more characters for this catalog).
  - The docs state a cost difference only where p < 0.05.
- **Noise.** Over 13 tasks, two setups that differ only in declaring `edit` and `write` came out 1.01 and 1.03 (2026-12-04). Seven tasks give a wider spread, so a ratio within about 5% of 1 means no difference.
- **Every run counts.** Runs that stop on an API error or a setup error are rerun with `--resume`. Nothing is rerun for any other reason.
