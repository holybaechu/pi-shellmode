# How it works

```mermaid
sequenceDiagram
    participant M as Model
    participant O as bash tool, Shellmode's override
    participant S as bash
    participant T as tool shim
    participant P as Pi
    M->>O: bash call with fetch fetch --url https://deno.com | grep curl
    O->>O: open a bridge with a random token
    O->>S: run the command, with the shims on PATH
    S->>T: fetch fetch --url https://deno.com
    T->>O: token, command, argv and stdin, over the bridge
    O->>P: ctx.executeTool("mcp__fetch__fetch", { url: "https://deno.com" })
    P-->>O: the result, after hooks and permission checks
    O-->>T: exit code, stdout and stderr
    T-->>S: stdout, into the pipe to grep
    S-->>O: the shell's output
    O-->>M: the output, capped
```

Shellmode overrides each shell tool Pi has active: `bash`, and `powershell` on Windows. Each call opens a private bridge, a named pipe on Windows and a socket elsewhere, guarded by a random token. The shell runs with `bin/` on `PATH`, so `tool` is a command there. Shellmode runs each nested call with `ctx.executeTool()`, so validation, hooks and permission checks apply as they do to the model's own calls. When the shell exits, the bridge closes and aborts the calls still running.

Shellmode also tells Pi which tools a command names, as codemode does. So a tool that registers late, such as one from an MCP server that is still connecting, is ready before the command runs.

Each tool namespace, such as an MCP server, gets a command of its own. The first time Shellmode sees a namespace, from Pi's tools or from the servers the `mcp_servers` section lists, it asks each active shell which of the names it could take are already commands: an executable on `PATH`, a builtin, keyword, alias or function. The command is the first name that is none of these and no other namespace's command in any case: the server's name, then the namespace's name with `__` as `-`, such as `mcp-test`, then that numbered, such as `mcp-test-2`. Then it copies the shims under the command's name into a temp directory that each shell call puts on `PATH` right after `bin/`. The shim tells the dispatcher its own name. The name holds for the session, and the directory goes when the session ends.

Pi's MCP extension registers its tools as `deferred`, so no request declares them. The shell's description gives each server's command one line, and `<server> --list` lists its tools. Requests leave out `tool_search` and `codemode`, which these commands replace, and the tools `tool_search` loaded. Pi's `mcp_servers` system prompt section says to load MCP tools with `tool_search` or call them from codemode, so each request gets it rewritten to list each server by its command and say how to run one. The session file keeps Pi's text.

## Output cap

When a shell call prints more than 256 lines or 10 KiB, the model gets the start and the end, with one line between them that names a file holding all of it:

```
[... 744 lines omitted. Full output: C:/Users/me/AppData/Local/Temp/pi-bash-3a485f16ad0f72af.log]
```

The exit code and the structured output do not change. The `outputCap` option in [Configuration](configuration.md) changes the limits or turns the cap off.

## Files

| File | Role |
|---|---|
| `src/index.ts` | The extension: the shell overrides and their descriptions |
| `src/command.ts` | Parsing `tool`'s arguments, `--help`, `--list` and the description section |
| `src/bridge.ts` | The pipe or socket server of one shell call |
| `src/namespaces.ts` | Each namespace's command name and its shim copies |
| `src/transport.ts` | How each shell gets its command ([Windows](windows.md)), and which names it already has |
| `src/output-cap.ts` | The output cap |
| `src/dispatcher.mjs` | The client the shims run, in plain JS because Node does not strip types under `node_modules` |
| `bin/tool` | The sh shim. Each server's command is a copy of it, and of `bin/tool.ps1`. |
| `bin/tool.ps1` | The PowerShell shim. It passes arguments through a temp file, so Windows PowerShell 5.1 cannot drop quotes or change the encoding. |
