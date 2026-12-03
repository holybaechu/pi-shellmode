'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const lte = require('../../functions/lte')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`lte('${v0}', '${v1}')`, () => {
      assert.equal(lte(v0, v1, loose), false)
      assert.equal(lte(v1, v0, loose), true)
      assert.equal(lte(v0, v0, loose), true)
      assert.equal(lte(v1, v1, loose), true)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`lte('${v0}', '${v1}')`, () => {
      assert.equal(lte(v0, v1, loose), true)
      assert.equal(lte(v1, v0, loose), true)
    })
  }
})
