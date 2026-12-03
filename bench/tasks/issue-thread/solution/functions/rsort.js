'use strict'

const compareBuild = require('./compare-build')
const rsort = (list, loose) => Array.from(list).sort((a, b) => compareBuild(b, a, loose))
module.exports = rsort
