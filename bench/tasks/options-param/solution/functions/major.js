'use strict'

const SemVer = require('../classes/semver')
const major = (a, options) => new SemVer(a, options).major
module.exports = major
