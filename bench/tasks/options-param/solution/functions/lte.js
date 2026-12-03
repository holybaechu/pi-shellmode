'use strict'

const compare = require('./compare')
const lte = (a, b, options) => compare(a, b, options) <= 0
module.exports = lte
