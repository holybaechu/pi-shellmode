# Snapshot provenance

`semver/` is npm/node-semver at tag v7.7.3.

- Repository: https://github.com/npm/node-semver
- Commit: a25789b09b1192fa8414c35f2cd679ae2e1d5192 (`chore: release 7.7.3`)
- License: ISC (`semver/LICENSE`)
- Size: 48 JavaScript files, 2,557 lines; 55 files, 180 KB in all

Exported with `git -c core.autocrlf=false archive v7.7.3`, so line endings are upstream's LF. Changes from upstream:

- Kept: `bin/`, `classes/`, `functions/`, `internal/`, `ranges/`, `index.js`, `preload.js`, `range.bnf`, `package.json`, `README.md`, `LICENSE`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `.npmrc`.
- Removed: `test/`, `tap-snapshots/`, `map.js` and `benchmarks/`, which need devDependencies (`tap`, `benchmark`) that a fresh checkout does not have; `CONTRIBUTING.md`, which tells contributors to run that suite; `.github/`, lint and release-please config, `.gitignore` and `CHANGELOG.md`.
- `package.json`: removed `scripts`, `devDependencies`, `tap` and `templateOSS`, so no documented command points at a runner that is not installed.

Tasks reuse later upstream changes as reference solutions: `inc-dotted-preid` is bea6028, `xrange-segments` is e583226 and `truncate` is 0d0a0a2, each applied to v7.7.3 alone. `require-extensions` has no upstream counterpart; its solution appends `.js` to the 112 extensionless relative requires and turns `require('../')` in `bin/semver.js` into `require('../index.js')`.

`../graders/fixtures/` holds v7.7.3's `test/fixtures` files, with their `require('../../internal/constants')` given a `.js` extension.
