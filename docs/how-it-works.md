# How it works

```mermaid
sequenceDiagram
    participant M as Model
    participant O as bash tool, Shellmode's override
    participant S as bash
    participant T as pi shim
    participant P as Pi
    M->>O: bash call with pi fetch fetch --url https://deno.com | grep curl
    O->>O: open a bridge with a random token
    O->>S: run the command, with the shims first on PATH
    S->>T: pi fetch fetch --url https://deno.com
    T->>O: token, command, argv and stdin, over the bridge
    O->>P: ctx.executeTool("mcp__fetch__fetch", { url: "https://deno.com" })
    P-->>O: the result, after hooks and permission checks
    O-->>T: exit code, stdout and stderr
    T-->>S: stdout, into the pipe to grep
    S-->>O: the shell's output
    O-->>M: the output, capped
```

Shellmode overrides each shell tool Pi has active: `bash`, and `powershell` on Windows. Each call opens a private bridge, a named pipe on Windows and a socket elsewhere, guarded by a random token. The shell runs with a directory of shims first on `PATH`, so `pi` is a command there. Shellmode writes the shims at the session's first shell call, under the `command` option's name, to a temp directory named `shellmode-bin-*`, and removes it when the session ends. Shellmode runs each nested call with `ctx.executeTool()`, so validation, hooks and permission checks apply as they do to the model's own calls. When the shell exits, the bridge closes and aborts the calls still running.

Shellmode also tells Pi which tools a command names, as codemode does: every tool for `pi --list`, and else the command's words and the groups they name. So a tool that registers late, such as one from an MCP server that is still connecting, is ready before the command runs. A command that never names `pi` waits for nothing.

## Pi's own CLI

The shims put `pi` ahead of Pi's own CLI on `PATH`, so each one reads its first argument before anything reaches the bridge. One of Pi's subcommands, or a flag `pi` does not own, goes to the next program of the same name on `PATH`, past the shims' directory, with every argument and stdin, and the shim exits with its exit code. The sh shim walks `PATH` itself, and the PowerShell shim asks `Get-Command` for every program of that name. The words are `PI_SUBCOMMANDS` and `OWN_FLAGS` in `src/command.ts`, and they are the same whatever the command's name. Any other first word names a group.

## Group names

Every call is `pi <group> <tool>`. The tools of no namespace are the group `tools`, and each tool namespace, such as an MCP server, is a group of its own. Shellmode names every group from all of Pi's tools and the servers Pi's `mcp_servers` section lists, so the description, the section, `--list` and each call agree. A namespace takes its own name: an MCP server's name as its tools spell it, such as `ci_runs`, or an extension namespace's first alias, or else its name. It takes Pi's namespace name instead, such as `mcp__ci_runs`, when its own name

- is not one word of letters, digits, `_` and `-` that starts with no `-`, as the command's own flags do,
- is `tools`,
- is one of Pi's subcommands, which `pi` hands to Pi's CLI, or
- is wanted by another namespace, as that namespace's own name or as its Pi namespace name.

Pi's namespace names are unique, and no namespace takes an own name that another namespace could take, so no name runs two things. A tool's name never comes first, so it takes no name from a group. A namespace whose Pi name fails the first three rules too has no group, and requests keep `tool_search` and `codemode`, which still reach its tools.

Pi's MCP extension registers its tools as `deferred`, so no request declares them. The shell's description gives each server's group one line, and `pi <server> --list` lists its tools. Requests leave out `tool_search` and `codemode`, which `pi` replaces, and the tools `tool_search` loaded. Pi's `mcp_servers` system prompt section says to load MCP tools with `tool_search` or call them from codemode, so each request gets it rewritten to list each server by its group and say how `pi` runs one. The session file keeps Pi's text.

## Images

A nested call's images go into the shell call's result, after its text, and `pi` prints a line for each instead. A shell call takes at most 4 images and 20 MiB of them, decoded. An image past that, or from a nested call that ends after the shell call, is left out, and its line says so. Pi resizes them as it does any tool's images.

## Output cap

When a shell call prints more than 256 lines or 10 KiB, the model gets the start and the end, with one line between them that names a file holding all of it:

```
[... 744 lines omitted. Full output: C:/Users/me/AppData/Local/Temp/pi-bash-3a485f16ad0f72af.log]
```

The exit code, the structured output and the images do not change. The `outputCap` option in [Configuration](configuration.md) changes the limits or turns the cap off.

## Files

| File | Role |
|---|---|
| `src/index.ts` | The extension: the shell overrides and their descriptions |
| `src/command.ts` | Parsing `pi`'s arguments, group names, `--help`, `--list` and the description section |
| `src/shims.ts` | The sh and PowerShell shims. The PowerShell one passes arguments through a temp file, so Windows PowerShell 5.1 cannot drop quotes or change the encoding. |
| `src/bridge.ts` | The pipe or socket server of one shell call |
| `src/transport.ts` | How each shell gets its command ([Windows](windows.md)) |
| `src/images.ts` | The images a shell call attaches |
| `src/output-cap.ts` | The output cap |
| `src/dispatcher.mjs` | The client the shims run, in plain JS because Node does not strip types under `node_modules` |
