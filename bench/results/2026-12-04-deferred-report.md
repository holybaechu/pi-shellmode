# Deferred tools, 2026-12-04

Pi's MCP extension registers MCP tools as `deferred` and activates `codemode`, or `tool_search` at `deferred` exposure. In those setups, does this branch's Shellmode cost less than Shellmode 0.1.0, and what does it cost against declaring every tool `direct`? The [plan](2026-12-04-deferred-plan.md) was written before the first run. Every run is in [2026-12-04-deferred-opus](2026-12-04-deferred-opus/report.md) and [2026-12-04-deferred-sonnet](2026-12-04-deferred-sonnet/report.md).

## Result

Yes. On both models it cost about a third less than 0.1.0 with `tool_search`, and 17% and 23% less than 0.1.0 with `codemode`, and it solved every run. So the change stays.

| Model | Against | Cost ratio | p | Token ratio | Solved: this branch, other |
|---|---|---:|---:|---:|---|
| Opus 5.5 | 0.1.0 with `tool_search` | 0.67 | < 0.0001 | 0.63 | 35, 35 of 35 |
| Opus 5.5 | 0.1.0 with `codemode` | 0.83 | 0.0004 | 0.72 | 35, 35 of 35 |
| Opus 5.5 | every tool `direct` | 1.00 | 0.97 | 0.89 | 35, 35 of 35 |
| Sonnet 5.5 | 0.1.0 with `tool_search` | 0.66 | < 0.0001 | 0.58 | 35, 35 of 35 |
| Sonnet 5.5 | 0.1.0 with `codemode` | 0.77 | < 0.0001 | 0.70 | 35, 34 of 35 |
| Sonnet 5.5 | every tool `direct` | 1.11 | 0.049 | 0.96 | 35, 35 of 35 |

The plan's bar against each 0.1.0 arm was a cost ratio of 1.05 or less, with at most one run fewer solved, on both models. Against `direct` the ratio was reported, not gated. The plan's next step, naming each namespace's tools in the description, was for a ratio above 1.15 on both models, and neither model crossed it. The ratios are computed as in the [2026-12-03 benchmark](2026-12-03-report.md).

## Notes

- Five of the seven tasks used the CI and issue tools. This branch ran `tool --list` in all 25 of those runs on each model, and Opus ran it in 2 other runs. No run called `tool_search` or `codemode`, which Shellmode hides.
- 0.1.0 with `tool_search` searched in all 25 of those runs, and the tools it loaded were declared in every later request. Its median cache writes were 2.5 and 2.9 times this branch's on `issue-thread`, and 7.6 and 4.9 times on `empty-alternative`, where it searched 2 or 3 times per run (Opus, Sonnet).
- 0.1.0 with `codemode` made 3 to 8 `codemode` calls per run on those tasks. On `issue-thread`, its median cache reads were 2.3 times this branch's on both models.
- Against `direct`, Sonnet took 17% more turns and used 4% fewer tokens. Opus took 7% more turns and used 11% fewer tokens.
- Sonnet's one failure was 0.1.0 with `codemode` on `release-sweep`: it did not close issue #686 with a comment.
- The `mcp_servers` section is emulated: each deferred arm lists its tools' namespaces in Pi's format, and the tools run in-process, not over an MCP transport. `test/mcp.test.ts` checks that Pi's MCP extension, with a stdio server, gives the model the same description and section.
- The setup matched the 2026-12-03 benchmark: Windows 11 with Git Bash, 40 tools, 5 runs per task, 3 runs at a time per model. No run hit an API error. A first launch had an invalid token, and its 69 runs failed on the first request at no cost. Its results dirs were deleted and the runs started fresh, instead of the plan's `--resume`.
