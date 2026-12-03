'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const gt = require('../../functions/gt')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`gt('${v0}', '${v1}')`, () => {
      assert.equal(gt(v0, v1, loose), true)
      assert.equal(gt(v1, v0, loose), false)
      assert.equal(gt(v0, v0, loose), false)
      assert.equal(gt(v1, v1, loose), false)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`gt('${v0}', '${v1}')`, () => {
      assert.equal(gt(v0, v1, loose), false)
      assert.equal(gt(v1, v0, loose), false)
    })
  }
})
