Rename the leftover `loose` parameters to `options`

Every function takes a final options object (`{ loose, includePrerelease }`), as the README says, and `true` still works as shorthand for `{ loose: true }` (`internal/parse-options.js` handles that). But many functions in `functions/` and `ranges/` still call that parameter `loose`, from the days when it was a boolean, and people reading the code conclude they can't pass `includePrerelease`. The README's `intersects(r1, r2, loose)` says the same.

- Rename every `loose` parameter in `functions/` and `ranges/` to `options` and update where it's used. Each function must keep accepting an options object, a boolean, or nothing, exactly as it does now.
- `diff` is the one function that ignores options: it parses both versions strictly. Give it a third `options` argument and parse both versions with it, so `semver.diff('=1.2.3', 'v1.2.4', { loose: true })` returns `'patch'`. Without options it should keep throwing on versions that only parse loosely.
- Fix the `intersects` entry in the README.

Leave the classes as they are; their `loose` properties are part of the public API.
