# Contributing

```bash
npm install
npm run pi          # Pi with the extension loaded from src/
npm run typecheck
npm test            # unit tests, and sessions with a faux model in bash, PowerShell 7 and Windows PowerShell 5.1
```

To use your checkout as an installed package, run `pi install ./path/to/pi-shellmode`.

The PowerShell tests run on Windows only. Linux and macOS have no test runs yet, so a report from either is welcome.

To check a change against real models, see [the benchmark](bench/README.md).

## Release

- Git stores `bin/tool` with mode 100755. To restore it from Windows, run `git update-index --chmod=+x bin/tool`.
- `npm pack` on Windows drops the executable bit, so pack and publish from macOS or Linux.
