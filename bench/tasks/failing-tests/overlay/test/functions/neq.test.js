'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const neq = require('../../functions/neq')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`neq('${v0}', '${v1}')`, () => {
      assert.equal(neq(v0, v1, loose), true)
      assert.equal(neq(v1, v0, loose), true)
      assert.equal(neq(v0, v0, loose), false)
      assert.equal(neq(v1, v1, loose), false)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`neq('${v0}', '${v1}')`, () => {
      assert.equal(neq(v0, v1, loose), false)
      assert.equal(neq(v1, v0, loose), false)
    })
  }
})
