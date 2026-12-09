# The `shellmode` command

`shellmode` runs a Pi tool from inside a Shellmode shell call. The `command` option in [Configuration](configuration.md) gives it another name.

Every tool is in a group, so every call has one form:

```
shellmode <group> <tool> --key value     flags from the tool's schema
shellmode --json <group> <tool> ...      the tool's structured output, as JSON; for an MCP tool, its data
shellmode <group> <tool> --help          the tool's flags
shellmode <group> --list                 the group's tools, with their flags
shellmode --list                         the groups
```

The tools of no namespace, such as your extensions' tools, are in the group `tools`:

```
shellmode tools get_issue --number 42
```

`shellmode <group> --list` prints each tool's line, as the shell's description does, so `shellmode tools --list | grep issue` shows the issue tools and their flags. For a flag that takes JSON, `shellmode <group> <tool> --help` also shows its schema. A tool's name without its group is a usage error, as is a group that does not exist.

## Servers

Each MCP server, and any other tool namespace, is a group:

```
shellmode zapier google_drive_find_multiple_files --title cash
shellmode zapier --list
```

`shellmode --list` prints one line per group: `zapier: 6 tools. shellmode zapier --list lists them`. A group is named as its tools spell its server's name, so the MCP server `ci-runs` is `ci_runs`. When that name is `tools` or another group's, the group goes by Pi's namespace name instead, such as `mcp__ci_runs`. A server that has not connected yet is still listed, and the first call waits for it. `shellmode zapier --list` and `shellmode zapier <tool> --help` also show each tool's usage notes.

## Flags

A flag's value follows it, as in `--key value` or `--key=value`. A string flag takes the raw value and a number flag a number. A boolean flag is bare, or `true` or `false`. A flag whose schema is one of these types or null, such as `{"anyOf": [{"type": "string"}, {"type": "null"}]}`, takes that type, so `--title cash` needs no JSON quotes. Objects, arrays and unions of several types take JSON.

Where a flag's schema accepts null, the value `null` sends null, so such a string flag cannot take the string `null`. A required flag can be left out when its schema declares a `default`, and the tool gets a copy of it, or else when its schema accepts null, and the tool gets null. `--help` shows each flag's default.

## Output

The tool's text goes to stdout and its errors to stderr.

| Exit | Meaning |
|---|---|
| 0 | The tool succeeded |
| 1 | The tool failed, or a hook blocked it |
| 2 | Usage error. Nothing ran. |
| 3 | `shellmode` ran outside a Shellmode shell call, or after it ended |

When a call's output is a JSON object or array that reaches the shell's output whole, at the start of a line, the model reads a view of it in its place if the view is shorter:

```text
success: true
rows[2]{id,cells.Name} (every row also has sheet=ws_1, bold=false):
  r1,Ada
  r2,"Lin, Jo"
message:
  subject: Re: Budget
  files|fromjson[1]: a.txt
```

An array of two or more objects with the same keys in the same order is a table, and nested objects with the same keys in the same order become dotted columns. A column with one value in every row is named once, in the header, but when every column has one value the first stays in the rows. Outside a table, a field's one-line string that holds a JSON object or array with something in it shows parsed, under `|fromjson`: the JSON it holds, not the string's own spacing or escapes. JSON that names a key twice, or has an integer-like key such as `"1"`, which JavaScript lists first, gets no view: a call's result shows as printed, and a field's string as a string. No value is left out.

Pipes, files and captures get the exact text. In the same shell call, printing a file or variable that holds a result shows it compactly too, and so does a line of other output that equals a call's whole result. When Pi cuts the shell's output to its last 2,000 lines or 50 KB, a result it cuts shows as printed.

The output cap counts the view. When the view is over the cap and the shell's own text is not, the model gets the shell's text. When both are over, the model gets the start and end of the view, and a line that counts the view's lines it leaves out and names a file that holds the shell's text, the JSON as printed. When no file can be saved, the model gets the whole view.

`--json` prints an MCP tool's data: its own `structuredContent`, else the JSON its one text part holds, as the server wrote it. When it has neither, as when its text is not JSON or it has several parts, `--json` prints Pi's whole call result. Any other tool prints its structured output.

An image in a tool's result goes to the model with the shell call's result, after its text, and `shellmode` prints a line in its place, such as `[image 1 attached: image/png]`. A shell call attaches at most 4 images and 20 MiB of them. Past that, the line says the image was left out. The output cap counts text only.

`shellmode` does not call Pi's built-in tools: `read`, `ls`, `grep`, `find`, `edit`, `write`, `bash`, `powershell` and `codemode`. The model reads and edits files with the shell itself.

## What the model sees

Shellmode adds a section to each shell's description. With one extension tool, `get_issue`, and the MCP server `zapier`, the `bash` description ends with this:

```text
In this shell, `shellmode` runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.
- `shellmode <group> <tool> --key value`, with the flags each tool lists, below or in `shellmode <group> --list`. `<json>` flags take JSON.
- `shellmode <group> <tool> --help` describes a tool. `shellmode --json <group> <tool> ...` prints its structured output as JSON.
- A call's JSON result is shown compactly wherever the output prints it whole. Pipes, files and variables hold the exact JSON.
- Errors go to stderr with a nonzero exit code. `shellmode` works only while this bash call runs.
- Run independent calls in parallel with `&` and `wait`.
Groups:
- tools (1 tool):
  - get_issue --number <int> [--comments]: Get an issue from the tracker.
    - Pass the issue number without a leading #.
- zapier (6 tools): Zapier actions
```

The `tools` group lists each of its tools: its flags, required ones first and optional ones in brackets, then the first line of its description. A hidden tool's usage notes (`promptGuidelines`) follow its line, because Pi leaves them out of the system prompt. Every other group gets one line, so a large MCP server stays short. PowerShell gets the same section in its own syntax. With Pi's built-in tools alone, `shellmode` has nothing to call, and the description stays Pi's own, apart from the output limit.
