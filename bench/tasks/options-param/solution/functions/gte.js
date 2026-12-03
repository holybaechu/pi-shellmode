'use strict'

const compare = require('./compare')
const gte = (a, b, options) => compare(a, b, options) >= 0
module.exports = gte
