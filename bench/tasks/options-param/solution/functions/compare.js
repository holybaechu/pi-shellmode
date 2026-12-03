'use strict'

const SemVer = require('../classes/semver')
const compare = (a, b, options) =>
  new SemVer(a, options).compare(new SemVer(b, options))

module.exports = compare
