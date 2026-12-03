'use strict'

const SemVer = require('../classes/semver')

// Parse each version once, not twice per comparison.
const rsort = (list, loose) => list
  .map(version => ({ version, parsed: new SemVer(version, loose) }))
  .sort((a, b) => b.parsed.compare(a.parsed) || b.parsed.compareBuild(a.parsed))
  .map(({ version }) => version)
module.exports = rsort
