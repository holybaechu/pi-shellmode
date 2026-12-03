'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const gte = require('../../functions/gte')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`gte('${v0}', '${v1}')`, () => {
      assert.equal(gte(v0, v1, loose), true)
      assert.equal(gte(v1, v0, loose), false)
      assert.equal(gte(v0, v0, loose), true)
      assert.equal(gte(v1, v1, loose), true)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`gte('${v0}', '${v1}')`, () => {
      assert.equal(gte(v0, v1, loose), true)
      assert.equal(gte(v1, v0, loose), true)
    })
  }
})
