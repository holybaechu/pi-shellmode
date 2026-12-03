'use strict'

const compareBuild = require('./compare-build')
const sort = (list, loose) => Array.from(list).sort((a, b) => compareBuild(a, b, loose))
module.exports = sort
