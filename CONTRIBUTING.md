# Contributing

Install [mise](https://mise.jdx.dev) and run `mise install` to get the Node, pnpm, and uv versions that CI uses. Without mise, install Node 24 and [pnpm](https://pnpm.io/installation).

```bash
pnpm install
pnpm run pi         # Pi with the extension loaded from src/
pnpm run typecheck
pnpm test           # unit tests, and sessions with a faux model in bash, PowerShell 7 and Windows PowerShell 5.1
```

To use your checkout as an installed package, run `pi install ./path/to/pi-shellmode`.

The PowerShell tests run on Windows only. CI runs the suite on Windows and Linux. macOS has no test runs yet, so a report from it is welcome.

To check a change against real models, see [the benchmark](bench/README.md).

## Commits and branches

Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, where the scope is optional.

```text
feat: add a timeout flag to the tool command
fix(bench): stop the watchdog after the last run
```

Name branches `type/short-description` with the same types, such as `feat/tool-timeout` or `fix/watchdog-exit`.

Types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.

## Release

- Git stores `bin/tool` with mode 100755. To restore it from Windows, run `git update-index --chmod=+x bin/tool`.
- `pnpm pack` on Windows drops the executable bit, so pack and publish from macOS or Linux.
