'use strict'

const compareBuild = require('./compare-build')
const sort = (list, options) => list.sort((a, b) => compareBuild(a, b, options))
module.exports = sort
