# How it works

```mermaid
sequenceDiagram
    participant M as Model
    participant O as bash tool, Shellmode's override
    participant S as bash
    participant T as tool shim
    participant P as Pi
    M->>O: bash call with tool mcp__fetch__fetch --url https://deno.com | grep curl
    O->>O: open a bridge with a random token
    O->>S: run the command, with bin/ on PATH
    S->>T: tool mcp__fetch__fetch --url https://deno.com
    T->>O: token, argv, stdin and cwd, over the bridge
    O->>P: ctx.executeTool("mcp__fetch__fetch", { url: "https://deno.com" })
    P-->>O: the result, after hooks and permission checks
    O-->>T: exit code, stdout and stderr
    T-->>S: stdout, into the pipe to grep
    S-->>O: the shell's output
    O-->>M: the output, capped
```

Shellmode overrides each shell tool Pi has active: `bash`, and `powershell` on Windows. Each call opens a private bridge, a named pipe on Windows and a socket elsewhere, guarded by a random token. The shell runs with `bin/` on `PATH`, so `tool` is a command there. Shellmode runs each nested call with `ctx.executeTool()`, so validation, hooks and permission checks apply as they do to the model's own calls. When the shell exits, the bridge closes and aborts the calls still running.

Shellmode also tells Pi which tools a command names, as codemode does. So a tool that registers late, such as one from an MCP server that is still connecting, is ready before the command runs.

Pi's MCP extension registers its tools as `deferred`, so no request declares them. The shell's description gives each namespace of deferred tools one line, and `tool --list` lists the tools. Requests leave out `tool_search` and `codemode`, which `tool` replaces, and the tools `tool_search` loaded. Pi's `mcp_servers` system prompt section says to load MCP tools with `tool_search` or call them from codemode, so each request gets it rewritten to point at `tool --list`. The session file keeps Pi's text. In the [benchmark](../bench/results/2026-12-04-deferred-report.md), this cost about a third less than Shellmode 0.1.0 with `tool_search`, and 17% to 23% less than with `codemode`. Against declaring the same tools `direct`, it cost the same on Opus and 11% more on Sonnet.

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
| `src/transport.ts` | How each shell gets its command ([Windows](windows.md)) |
| `src/output-cap.ts` | The output cap |
| `src/dispatcher.mjs` | The client the shims run, in plain JS because Node does not strip types under `node_modules` |
| `bin/tool` | The sh shim |
| `bin/tool.ps1` | The PowerShell shim. It passes arguments through a temp file, so Windows PowerShell 5.1 cannot drop quotes or change the encoding. |
