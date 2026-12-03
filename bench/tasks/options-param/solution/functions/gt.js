'use strict'

const compare = require('./compare')
const gt = (a, b, options) => compare(a, b, options) > 0
module.exports = gt
