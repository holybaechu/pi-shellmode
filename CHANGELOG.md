# Changelog

## [Unreleased]

- `tool` no longer calls Pi's `edit` and `write`, and their stdin forms are gone. The model edits files with the shell, and `declare` keeps `edit` or `write` as a tool of its own.
- Pi's `mcp_servers` section also shows how to run a tool with `tool`. Until a deferred or codemode MCP server connects, a session with no other tool to call gets no Shellmode section.
- Deferred tools, such as MCP servers' tools, get one line per namespace in the shell's description.
- `tool --list` shows each tool's flags, as the shell's description does.
- `tool <name> --help` shows the schema of each flag that takes JSON.
- Requests leave out `tool_search`, `codemode` and the tools `tool_search` loaded, because `tool` reaches them. `declare` keeps them.
- Pi's `mcp_servers` system prompt section points at `tool --list` instead of `tool_search` and codemode.

## [0.1.0]

First release.

- `tool` runs Pi tools from bash and PowerShell, with flags from each tool's schema, JSON on stdin, and search/replace blocks for `edit`.
- The model sees only its shells. `declare` keeps chosen tools declared as well.
- Shell output over 256 lines or 10 KiB keeps its start and end, and names a file with all of it.
