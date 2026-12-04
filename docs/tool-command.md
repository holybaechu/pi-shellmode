# The `tool` command

`tool` runs a Pi tool from inside a Shellmode shell call.

```
tool <name> --key value      flags from the tool's schema
tool <name> - <<'EOF'        every argument as one JSON object on stdin
tool edit <path> <<'EOF'     search/replace blocks on stdin
tool write <path> <<'EOF'    the file's content on stdin
tool --json <name> ...       the tool's structured output, as JSON
tool <name> --help           the tool's flags
tool --list                  every tool `tool` can call, with its flags
```

`tool --list` prints one line per tool, as the shell's description does, so `tool --list | grep issue` shows the issue tools and their flags. For a flag that takes JSON, `tool <name> --help` also shows its schema.

## Flags

A string flag takes the raw value and a number flag a number. A boolean flag is bare, or `true` or `false`. Objects, arrays and unions take JSON. `-` cannot be mixed with flags.

A relative `path` for `edit` or `write` resolves against the shell's current directory, so `cd sub && tool write --path cfg.txt --content x` writes `sub/cfg.txt`. Other tools get their `path` as typed.

## Output

The tool's text goes to stdout and its errors to stderr.

| Exit | Meaning |
|---|---|
| 0 | The tool succeeded |
| 1 | The tool failed, or a hook blocked it |
| 2 | Usage error. Nothing ran. |
| 3 | `tool` ran outside a Shellmode shell call, or after it ended |

`tool` does not call `read`, `ls`, `grep` or `find`, because the shell does their job. It does not call `bash`, `powershell` or `codemode` either.

## Edit and write

`tool edit` takes one or more search/replace blocks, so code needs no JSON escaping:

```bash
tool edit src/app.js <<'EOF'
<<<<<<< SEARCH
const retries = 3;
=======
const retries = 5;
>>>>>>> REPLACE
EOF
```

In PowerShell, pipe a here-string. Its closing `'@` must start the line.

```powershell
@'
first line
'@ | tool write notes.txt
```

As with Pi's `edit`, each SEARCH must match one unique part of the file. A CRLF file stays CRLF. An empty REPLACE deletes the text but keeps its line break.

## What the model sees

Shellmode adds a section to each shell's description. With Pi's default tools, the `bash` description ends with this:

```text
This shell has a `tool` command that runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.
- `tool <name> --key value` or `--key=value`, with the flags each tool lists below. `<json>` takes JSON, and a bare boolean flag means true.
- `tool <name> - <<'EOF'` followed by one JSON object of all arguments and `EOF`: use it for nested values. It cannot be mixed with flags.
- `tool --json <name> ...` prints the tool's structured output as JSON when it has one. `tool <name> --help` describes a tool and its flags.
- Output goes to stdout and errors to stderr. Exit codes: 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. `tool` only works while this bash call runs, so background jobs that outlive the call get 3.
- Run independent calls in parallel with `&` and `wait`, or `xargs -P`.
- Make code changes with `tool edit`, which keeps the file's line endings and fails loudly when the old text is not found, and create files with `tool write <path> <<'EOF'`. Shell commands remain the right tool for mechanical rewrites across many files. One `tool edit` call takes one or more blocks like this:
tool edit src/app.js <<'EOF'
<<<<<<< SEARCH
const retries = 3;
=======
const retries = 5;
>>>>>>> REPLACE
EOF
Tools:
- edit --path <str> --edits <json>: Edit a single file using exact text replacement. Every edits[].oldText must match a unique, non-overlapping region of the original file. If two changes affect the same block or nearby lines, merge them into one edit instead of emitting overlapping edits. Do not include large unchanged regions just to connect distant changes.
- write --path <str> --content <str>: Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.
```

Each tool gets one line: its flags, required ones first and optional ones in brackets, then the first line of its description. A hidden tool's usage notes (`promptGuidelines`) follow its line, because Pi leaves them out of the system prompt. PowerShell gets the same section in its own syntax. A shell with no tool to list gets no section.
