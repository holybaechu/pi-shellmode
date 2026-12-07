# The `tool` command

`tool` runs a Pi tool from inside a Shellmode shell call.

```
tool <name> --key value      flags from the tool's schema
tool <name> - <<'EOF'        every argument as one JSON object on stdin
tool --json <name> ...       the tool's structured output, as JSON
tool <name> --help           the tool's flags
tool --list                  every tool `tool` can call, with its flags
```

`tool --list` prints one line per tool, as the shell's description does, so `tool --list | grep issue` shows the issue tools and their flags. For a flag that takes JSON, `tool <name> --help` also shows its schema.

## A command per MCP server

Each MCP server, and any other tool namespace, is a command of its own that works like `tool`:

```
zapier google_drive_find_multiple_files --title cash
zapier --list
```

Its tools are not `tool` commands, and `tool --list` ends with one line per server: `zapier: 6 tools. zapier --list lists them`. The command is the server's name as its tool names spell it, so `ci-runs` gets `ci_runs`. A server named like a command the shell already has, such as `test`, or like another server's command in any case, gets `mcp-test` instead, and `mcp-test-2` when that is taken too. A command starts with a letter, so a server named `1gb` gets `mcp-1gb`. A server that has not connected yet still has its command, and the first call waits for it. `zapier --list` and `zapier <tool> --help` also show each tool's usage notes.

## Flags

A string flag takes the raw value and a number flag a number. A boolean flag is bare, or `true` or `false`. Objects, arrays and unions take JSON. `-` cannot be mixed with flags.

## Output

The tool's text goes to stdout and its errors to stderr.

| Exit | Meaning |
|---|---|
| 0 | The tool succeeded |
| 1 | The tool failed, or a hook blocked it |
| 2 | Usage error. Nothing ran. |
| 3 | `tool` ran outside a Shellmode shell call, or after it ended |

`tool` does not call Pi's built-in tools: `read`, `ls`, `grep`, `find`, `edit`, `write`, `bash`, `powershell` and `codemode`. The model reads and edits files with the shell itself.

## What the model sees

Shellmode adds a section to each shell's description. With one extension tool, `get_issue`, the `bash` description ends with this:

```text
This shell has a `tool` command that runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.
- `tool <name> --key value` or `--key=value`, with the flags each tool lists below. `<json>` takes JSON, and a bare boolean flag means true.
- `tool <name> - <<'EOF'` followed by one JSON object of all arguments and `EOF`: use it for nested values. It cannot be mixed with flags.
- `tool --json <name> ...` prints the tool's structured output as JSON when it has one. `tool <name> --help` describes a tool and its flags.
- Output goes to stdout and errors to stderr. Exit codes: 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. `tool` only works while this bash call runs, so background jobs that outlive the call get 3.
- Run independent calls in parallel with `&` and `wait`, or `xargs -P`.
Tools:
- get_issue --number <int> [--comments]: Get an issue from the tracker.
  - Pass the issue number without a leading #.
```

Each tool gets one line: its flags, required ones first and optional ones in brackets, then the first line of its description. A hidden tool's usage notes (`promptGuidelines`) follow its line, because Pi leaves them out of the system prompt. PowerShell gets the same section in its own syntax. With Pi's built-in tools alone, `tool` has nothing to call, and the description stays Pi's own.

Each server's command gets one line too, after a sentence that says how to use them:

```text
Each namespace below is a command that works like `tool`: `<command> --list` lists its tools with their flags, and `<command> <tool> --key value` runs one.
- zapier (6 tools): Zapier actions
```

When `tool` itself has nothing to call, the section teaches `<command> <tool>` instead of `tool <name>` and ends with `Commands:` and the same lines.
