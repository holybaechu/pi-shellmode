'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const eq = require('../../functions/eq')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`eq('${v0}', '${v1}')`, () => {
      assert.equal(eq(v0, v1, loose), false)
      assert.equal(eq(v1, v0, loose), false)
      assert.equal(eq(v0, v0, loose), true)
      assert.equal(eq(v1, v1, loose), true)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`eq('${v0}', '${v1}')`, () => {
      assert.equal(eq(v0, v1, loose), true)
      assert.equal(eq(v1, v0, loose), true)
    })
  }
})
