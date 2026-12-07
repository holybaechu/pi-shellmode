# Windows

On Windows, Pi's `bash` tool runs Git Bash. Pi also has a `powershell` tool, off by default. Shellmode works in either.

```bash
pi --tools +powershell,-bash   # PowerShell instead of bash
pi --tools +powershell         # both
```

`"defaultTools": ["-bash", "+powershell"]` in `~/.pi/agent/settings.json` makes the swap permanent. Pi does not fall back to PowerShell when it finds no bash, so without Git Bash, select `powershell`. Pi runs PowerShell 7 when it finds it, and Windows PowerShell 5.1 otherwise.

## Git Bash

- Shellmode runs each command from a script file, because Git Bash halves backslashes in a `-c` argument and cuts it near 8K characters.
- `pi` turns off Git Bash's path rewriting, so arguments such as `"// header"` and `/d/x` arrive as typed.
- WSL's `bash.exe` cannot run `pi`, because WSL passes none of Shellmode's environment variables into Linux.

## PowerShell

- PowerShell 7 prints plain text, without ANSI escape codes.
- `pi`'s exit code is in `$LASTEXITCODE`, and that of Pi's own CLI when `pi` hands a call on to it.
- A command over 32,767 characters fails with `spawn ENAMETOOLONG`.
- In Windows PowerShell 5.1, a `Start-Job` job starts in `Documents`. Begin its script block with `Set-Location -LiteralPath $using:PWD`.
