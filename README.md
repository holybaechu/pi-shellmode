<h1 align="center">pi-shellmode</h1>

<p align="center">Call Pi tools from the shell. Pipe them, loop them, run them in parallel.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/pi-shellmode"><img alt="npm version" src="https://img.shields.io/npm/v/pi-shellmode"></a>
  <a href="https://github.com/holybaechu/pi-shellmode/blob/main/LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-blue"></a>
  <a href="https://pi.dev"><img alt="Pi 1.7.0 or later" src="https://img.shields.io/badge/pi-1.7.0%2B-6f42c1"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="A bash loop that calls an MCP fetch tool">
</picture>

The model gets one tool, its shell. `edit`, `write` and your extensions' tools become `tool` commands inside it. Above, one bash call loops over three homepages, fetches each with an MCP server's tool, and greps out the install lines. Each `tool` call still goes through Pi's hooks and permission checks.

## Try it

```bash
pi -e npm:pi-shellmode        # this session only
pi install npm:pi-shellmode   # every session
```

You need Pi 1.7.0 or later. On Windows, Pi's `bash` is Git Bash. To use PowerShell instead, run `pi --tools +powershell,-bash`.

## Why it costs less

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark-dark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="Cost per task run: Shellmode costs least on Opus and Sonnet">
</picture>

Counting each task equally, Shellmode cost 10% less than codemode on Opus and 21% less on Sonnet, and about 30% less than Pi's default tools on both. Opus solved every run in every setup. Sonnet solved 61 of 65 runs with Shellmode or codemode, and 64 with Pi's default tools.

- **A shorter prompt.** The shell's description lists each tool on one line, so the first request is 41% smaller than codemode's and half the size of Pi's default.
- **No lookups.** The model never asked for a tool's flags. Codemode scripts searched for tools in about half the runs.
- **Long output stays out.** `grep` and `head` cut a CI log or a long issue thread before the model reads it.

The benchmark ran 390 runs on Windows with Git Bash. The [report](bench/results/2026-12-03-report.md) has every task, failure and limit.

## Documentation

- [The `tool` command](docs/tool-command.md)
- [Configuration](docs/configuration.md)
- [How it works](docs/how-it-works.md)
- [Windows](docs/windows.md)
- [Benchmark](bench/README.md)
- [Contributing](CONTRIBUTING.md)

## License

[GPL-3.0-only](LICENSE)
