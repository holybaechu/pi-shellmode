`inc` restarts the prerelease counter when the preid contains a dot

```js
semver.inc('1.2.3-alpha.beta.1', 'prerelease', 'alpha.beta')
// got:      '1.2.3-alpha.beta.0'
// expected: '1.2.3-alpha.beta.2'

semver.inc('3.0.0-alpha.beta.5.4', 'prerelease', 'alpha.beta')
// got:      '3.0.0-alpha.beta.0'
// expected: '3.0.0-alpha.beta.5.5'
```

With a single-identifier preid this works: `semver.inc('1.2.3-alpha.1', 'prerelease', 'alpha')` gives `1.2.3-alpha.2`. A dotted preid should behave the same way. When the current prerelease starts with all of the preid's identifiers and the identifier right after them is a number, keep the existing prerelease and bump it, the same as the single-identifier case does, instead of replacing it with `<preid>.0`. So `inc('3.0.0-alpha.beta.5.4', 'prerelease', 'alpha.beta.5')` also gives `3.0.0-alpha.beta.5.5`.

When the identifier after the preid is not a number, the result stays as it is today: `inc('3.0.0-alpha.beta.gamma', 'prerelease', 'alpha.beta')` gives `3.0.0-alpha.beta.0`.

`SemVer#inc` has the same problem and needs the same fix. Nothing else about `inc` should change.
