# The `pi` command

`pi` runs a Pi tool from inside a Shellmode shell call. The `command` option in [Configuration](configuration.md) gives it another name.

Every tool is in a group, so every call has one form:

```
pi <group> <tool> --key value     flags from the tool's schema
pi <group> <tool> - <<'EOF'       every argument as one JSON object on stdin
pi --json <group> <tool> ...      the tool's structured output, as JSON
pi <group> <tool> --help          the tool's flags
pi <group> --list                 the group's tools, with their flags
pi --list                         the groups
```

The tools of no namespace, such as your extensions' tools, are in the group `tools`:

```
pi tools get_issue --number 42
```

`pi <group> --list` prints one line per tool, as the shell's description does, so `pi tools --list | grep issue` shows the issue tools and their flags. For a flag that takes JSON, `pi <group> <tool> --help` also shows its schema. A tool's name without its group is a usage error, as is a group that does not exist.

## Servers

Each MCP server, and any other tool namespace, is a group:

```
pi zapier google_drive_find_multiple_files --title cash
pi zapier --list
```

`pi --list` prints one line per group: `zapier: 6 tools. pi zapier --list lists them`. A group is named as its tools spell its server's name, so the MCP server `ci-runs` is `ci_runs`. When that name is `tools`, a word for Pi's CLI, or another group's, the group goes by Pi's namespace name instead, such as `mcp__ci_runs`. A server that has not connected yet is still listed, and the first call waits for it. `pi zapier --list` and `pi zapier <tool> --help` also show each tool's usage notes.

## Pi's own CLI

Inside a shell call, `pi` hides Pi's own CLI, so it hands these on to the next `pi` on `PATH`, with every argument, stdin and the exit code:

- Pi's subcommands: `auth`, `config`, `install`, `list`, `mcp`, `remove`, `uninstall` and `update`.
- Every flag but `--list`, `--help` and `--json`, such as `pi --version`.

Any other first word names a group, so `pi zappier --list` is a usage error that lists the groups. So is a word for Pi's CLI when no other `pi` is on `PATH`. These words are the same whatever the command's name.

## Flags

A string flag takes the raw value and a number flag a number. A boolean flag is bare, or `true` or `false`. Objects, arrays and unions take JSON. A required flag whose schema accepts null can be left out, and the tool gets null. `-` cannot be mixed with flags.

## Output

The tool's text goes to stdout and its errors to stderr.

| Exit | Meaning |
|---|---|
| 0 | The tool succeeded |
| 1 | The tool failed, or a hook blocked it |
| 2 | Usage error. Nothing ran. |
| 3 | `pi` ran outside a Shellmode shell call, or after it ended |

An image in a tool's result goes to the model with the shell call's result, after its text, and `pi` prints a line in its place, such as `[image 1 attached: image/png]`. A shell call attaches at most 4 images and 20 MiB of them. Past that, the line says the image was left out. The output cap counts text only.

`pi` does not call Pi's built-in tools: `read`, `ls`, `grep`, `find`, `edit`, `write`, `bash`, `powershell` and `codemode`. The model reads and edits files with the shell itself.

## What the model sees

Shellmode adds a section to each shell's description. With one extension tool, `get_issue`, and the MCP server `zapier`, the `bash` description ends with this:

```text
This shell has a `pi` command that runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.
- `pi <group> <tool> --key value` or `--key=value`, with the flags each tool lists, below or in `pi <group> --list`. `<json>` takes JSON, and a bare boolean flag means true.
- `pi <group> <tool> - <<'EOF'` followed by one JSON object of all arguments and `EOF`: use it for nested values. It cannot be mixed with flags.
- `pi --json <group> <tool> ...` prints the tool's structured output as JSON when it has one. `pi <group> <tool> --help` describes a tool and its flags.
- Output goes to stdout and errors to stderr. Exit codes: 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. `pi` only works while this bash call runs, so background jobs that outlive the call get 3.
- Run independent calls in parallel with `&` and `wait`, or `xargs -P`.
Groups:
- tools (1 tool):
  - get_issue --number <int> [--comments]: Get an issue from the tracker.
    - Pass the issue number without a leading #.
- zapier (6 tools): Zapier actions
```

The `tools` group lists each of its tools: its flags, required ones first and optional ones in brackets, then the first line of its description. A hidden tool's usage notes (`promptGuidelines`) follow its line, because Pi leaves them out of the system prompt. Every other group gets one line, so a large MCP server stays short. PowerShell gets the same section in its own syntax. With Pi's built-in tools alone, `pi` has nothing to call, and the description stays Pi's own.
