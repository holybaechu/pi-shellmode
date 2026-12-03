'use strict'

const SemVer = require('../classes/semver')

// Parse each version once, not twice per comparison.
const sort = (list, loose) => list
  .map(version => ({ version, parsed: new SemVer(version, loose) }))
  .sort((a, b) => a.parsed.compare(b.parsed) || a.parsed.compareBuild(b.parsed))
  .map(({ version }) => version)
module.exports = sort
