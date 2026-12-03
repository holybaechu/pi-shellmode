'use strict'

const compare = require('./compare')
const rcompare = (a, b, options) => compare(b, a, options)
module.exports = rcompare
