# Changelog

## [Unreleased]

- `shellmode` replaces `tool`, with no alias. Every call is `shellmode <group> <tool> --key value`: the tools of no namespace are the group `tools`, and each MCP server or other namespace is a group of its own. `shellmode --list` lists the groups, and `shellmode <group> --list` a group's tools.
- A tool's name without its group, such as `shellmode get_issue`, is a usage error that lists the groups.
- `tool <name> -`, which read every argument as one JSON object on stdin, is gone. Flags pass every argument, and a lone `-` is a usage error.
- `shellmode` hands nothing to another program. A flag it does not own, such as `--version`, is a usage error.
- A group goes by its server's or namespace's own name, or by Pi's namespace name, such as `mcp__zapier`, when that name is `tools` or another group's. A group keeps its name for the whole session.
- The `command` option gives the command another name. Shellmode warns at session start when a program of that name is on `PATH`, because the command hides it in shell calls.
- A required flag can be left out when its schema declares a `default`, and the tool gets the default, or else when its schema accepts null, and the tool gets null. `--help` shows each default.
- A flag whose schema is a string, integer, number or boolean, or null, takes that type, so `--title cash` needs no JSON quotes. Where a flag's schema accepts null, `null` sends null.
- Images in a nested call's result reach the model with the shell call's result, at most 4 images and 20 MiB per shell call.
- `shellmode` does not call Pi's `edit` and `write`, and their stdin forms are gone. The model edits files with the shell, and `declare` keeps `edit` or `write` as a tool of its own.
- When Shellmode hides Pi's `edit` or `write`, the shell's description gives their usage notes in shell terms, because Pi's system prompt leaves them out with the tool.
- Until a deferred or codemode MCP server connects, a session with no other tool to call gets no Shellmode section.
- Each namespace, such as an MCP server, gets one line in the shell's description, however Pi exposes its tools.
- The Shellmode section of each shell's description is shorter. It no longer mentions `--key=value`, bare booleans, the exit codes, background jobs or `xargs -P`, which all still work.
- `shellmode <group> --list` shows each tool's flags, as the shell's description does, and it and `shellmode <group> <tool> --help` show each tool's usage notes.
- `shellmode <group> <tool> --help` shows the schema of each flag that takes JSON.
- `shellmode <group> --list` and the shell's description show a flag's default when it is a short string, number or boolean, as in `[--row_count <int> (default 10)]`.
- Requests leave out `tool_search`, `codemode` and the tools `tool_search` loaded, because `shellmode` reaches them. `declare` keeps them.
- Pi's `mcp_servers` system prompt section lists each server by its group and says how `shellmode` runs it, instead of pointing at `tool_search` and codemode.
- The output cap is 1,000 lines and 32 KiB, up from 256 lines and 10 KiB. Each end of capped output shows the whole lines that fit its half of the bytes. A line over 512 bytes that does not fit what is left shows its start or its end instead of nothing, as does a shorter one at an end that shows nothing else, and the marker line says which line it cut.
- When Pi kept only the end of a shell call's output, the start and the end the model gets come from the file Pi saved, which holds all of it, so the start is the output's own and not that of what Pi kept. The output cap's line names that file in place of Pi's `[Showing ...]` line, also when the call times out or is aborted. When Pi could not save the file, the model gets all Pi kept.
- When the PowerShell shim's request file cannot be read, `shellmode` prints one line and exits 3, not a stack trace and exit 1.
- Pi's settings set Shellmode's options under `shellmode`, in `~/.pi/agent/settings.json` or a trusted project's `.pi/settings.json`. An option passed to `createShellmodeExtension` wins over the setting.
- An SDK agent imports `createShellmodeExtension` from `pi-shellmode`. The path `pi-shellmode/src/index.ts` no longer resolves.
- The package ships type declarations, so a TypeScript project imports it without `allowImportingTsExtensions`.

## [0.1.0]

First release.

- `tool` runs Pi tools from bash and PowerShell, with flags from each tool's schema, JSON on stdin, and search/replace blocks for `edit`.
- The model sees only its shells. `declare` keeps chosen tools declared as well.
- Shell output over 256 lines or 10 KiB keeps its start and end, and names a file with all of it.
