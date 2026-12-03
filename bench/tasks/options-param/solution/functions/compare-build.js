'use strict'

const SemVer = require('../classes/semver')
const compareBuild = (a, b, options) => {
  const versionA = new SemVer(a, options)
  const versionB = new SemVer(b, options)
  return versionA.compare(versionB) || versionA.compareBuild(versionB)
}
module.exports = compareBuild
