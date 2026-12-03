'use strict'

const compareBuild = require('./compare-build')
const rsort = (list, options) => list.sort((a, b) => compareBuild(b, a, options))
module.exports = rsort
