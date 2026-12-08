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

The model gets one tool, its shell, and edits files with it. Your extensions' tools and MCP servers become `shellmode` commands inside it. Above, one bash call loops over three homepages, fetches each with the `fetch` server, and greps out the install lines. Each call still goes through Pi's hooks and permission checks.

## Try it

```bash
pi -e npm:pi-shellmode        # this session only
pi install npm:pi-shellmode   # every session
```

You need Pi 1.7.0 or later. On Windows, Pi's `bash` is Git Bash. To use PowerShell instead, run `pi --tools +powershell,-bash`.

The model edits files and filters tool output with programs in its shell, so put `python3` and `jq` on `PATH`. Without them, it writes an edit script or a JSON filter, gets `command not found`, and writes it again.

## Documentation

- [The `shellmode` command](docs/command.md)
- [Configuration](docs/configuration.md)
- [How it works](docs/how-it-works.md)
- [Windows](docs/windows.md)
- [Benchmark](bench/README.md)
- [Contributing](CONTRIBUTING.md)

## License

[GPL-3.0-only](LICENSE)
