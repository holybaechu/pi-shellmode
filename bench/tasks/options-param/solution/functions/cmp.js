'use strict'

const eq = require('./eq')
const neq = require('./neq')
const gt = require('./gt')
const gte = require('./gte')
const lt = require('./lt')
const lte = require('./lte')

const cmp = (a, op, b, options) => {
  switch (op) {
    case '===':
      if (typeof a === 'object') {
        a = a.version
      }
      if (typeof b === 'object') {
        b = b.version
      }
      return a === b

    case '!==':
      if (typeof a === 'object') {
        a = a.version
      }
      if (typeof b === 'object') {
        b = b.version
      }
      return a !== b

    case '':
    case '=':
    case '==':
      return eq(a, b, options)

    case '!=':
      return neq(a, b, options)

    case '>':
      return gt(a, b, options)

    case '>=':
      return gte(a, b, options)

    case '<':
      return lt(a, b, options)

    case '<=':
      return lte(a, b, options)

    default:
      throw new TypeError(`Invalid operator: ${op}`)
  }
}
module.exports = cmp
