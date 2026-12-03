'use strict'

const SemVer = require('../classes/semver')
const minor = (a, options) => new SemVer(a, options).minor
module.exports = minor
