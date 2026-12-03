Ranges with a number after a wildcard are silently accepted

`1.x.5` isn't a meaningful range: once the minor version is a wildcard, the patch can't be pinned. semver accepts it anyway and treats it as `>=1.0.0 <2.0.0-0`, so `semver.satisfies('1.9.0', '1.x.5')` is `true`. The same happens with `1.*.5`, `x.1`, `x.1.2` and `x.x.1`.

A range written as a partial version where a wildcard (`x`, `X` or `*`) is followed by a number should be invalid, like any other malformed range:

- `semver.validRange('1.x.5')` returns `null`
- `new semver.Range('1.x.5')` throws a `TypeError`
- `semver.satisfies(version, '1.x.5')` is `false` for every version

This also applies when such a part appears in a larger range, so `1.x.5 || 2.x` is invalid as a whole.

Wildcard ranges without a number after the wildcard must keep working exactly as they do now: `1.x`, `1.x.x`, `1.2.x`, `1.*`, `x`, `*`, `~1.x`, `^1.x`, `1.x || 2.x`.
