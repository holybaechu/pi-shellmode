'use strict'

const compare = require('./compare')
const lt = (a, b, options) => compare(a, b, options) < 0
module.exports = lt
