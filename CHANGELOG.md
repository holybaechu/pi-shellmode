# Changelog

## [0.1.0]

First release.

- `tool` runs Pi tools from bash and PowerShell, with flags from each tool's schema, JSON on stdin, and search/replace blocks for `edit`.
- The model sees only its shells. `declare` keeps chosen tools declared as well.
- Shell output over 256 lines or 10 KiB keeps its start and end, and names a file with all of it.
