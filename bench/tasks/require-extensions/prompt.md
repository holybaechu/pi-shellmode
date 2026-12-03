Use explicit file extensions in relative `require()` calls

Some of the bundlers and module loaders we ship this package through don't try extensions when they resolve a path, so `require('../classes/semver')` fails there while `require('../classes/semver.js')` works.

Please change every relative `require()` in the package (`index.js`, `preload.js`, `bin/`, `classes/`, `functions/`, `internal/`, `ranges/`) to name the file it loads, extension included, for example `require('../classes/semver.js')`. Requires that already have an extension and requires of Node built-ins stay as they are. Don't rename or move any files, and don't change any behaviour or exports.
