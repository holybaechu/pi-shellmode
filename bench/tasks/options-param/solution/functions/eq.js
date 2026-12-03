'use strict'

const compare = require('./compare')
const eq = (a, b, options) => compare(a, b, options) === 0
module.exports = eq
