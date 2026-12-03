'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const rcompare = require('../../functions/rcompare')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('rcompare', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`rcompare('${v0}', '${v1}')`, () => {
      assert.equal(rcompare(v0, v1, loose), -1)
      assert.equal(rcompare(v1, v0, loose), 1)
    })
  }
  for (const [v0, v1, loose] of equality) {
    test(`rcompare('${v0}', '${v1}')`, () => {
      assert.equal(rcompare(v0, v1, loose), 0)
      assert.equal(rcompare(v1, v0, loose), 0)
    })
  }
})
