'use strict'

const SemVer = require('../classes/semver')
const patch = (a, options) => new SemVer(a, options).patch
module.exports = patch
