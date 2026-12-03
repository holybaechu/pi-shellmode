'use strict'

const compare = require('./compare')
const neq = (a, b, options) => compare(a, b, options) !== 0
module.exports = neq
