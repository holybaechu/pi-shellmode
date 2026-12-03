'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const compare = require('../../functions/compare')
const SemVer = require('../../classes/semver')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`compare('${v0}', '${v1}')`, () => {
      assert.equal(compare(v0, v1, loose), 1)
      assert.equal(compare(v1, v0, loose), -1)
      assert.equal(compare(v0, v0, loose), 0)
      assert.equal(compare(v1, v1, loose), 0)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`compare('${v0}', '${v1}')`, () => {
      assert.equal(compare(v0, v1, loose), 0)
      assert.equal(compare(v1, v0, loose), 0)
      assert.equal(compare(new SemVer(v0, loose), new SemVer(v1, loose)), 0)
    })
  }
})
