Add a `truncate` function

I'd like a function that drops the parts of a version below a given release type, for example `semver.truncate('1.2.3-rc.1+build.5', 'minor') === '1.2.0'`.

- Export it as `semver.truncate(version, releaseType, options)` and as the module `semver/functions/truncate`, like the other functions, and document it in the README.
- `version` is a version string or a `SemVer` object. It returns the truncated version as a string.
- It returns `null` when the version is invalid, or when `releaseType` is not one of `RELEASE_TYPES` (`major`, `premajor`, `minor`, `preminor`, `patch`, `prepatch`, `prerelease`).
- Build metadata is always removed.
- `major` also removes the prerelease and sets minor and patch to 0. `minor` removes the prerelease and sets patch to 0. `patch` removes the prerelease.
- The `pre*` types only remove build metadata: `truncate('4.5.6-rc2+dadb0d', 'prepatch') === '4.5.6-rc2'`, `truncate('4.5.6+dadb0d', 'premajor') === '4.5.6'`.
- It never modifies a `SemVer` object passed to it. `options` (`loose`, `includePrerelease`) is used when parsing the version.
