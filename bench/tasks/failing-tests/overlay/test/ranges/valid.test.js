'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const validRange = require('../../ranges/valid')
const rangeParse = require('../fixtures/range-parse')

const opts = (options) => (options && Object.keys(options).length ? ` ${JSON.stringify(options)}` : '')

describe('valid range test', () => {
  // validRange(range) -> result
  // translate ranges into their canonical form
  for (const [pre, wanted, options] of rangeParse) {
    test(`validRange(${JSON.stringify(pre)})${opts(options)}`, () => {
      assert.equal(validRange(pre, options), wanted)
    })
  }
})
