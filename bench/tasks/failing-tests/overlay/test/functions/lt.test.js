'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const lt = require('../../functions/lt')
const comparisons = require('../fixtures/comparisons')
const equality = require('../fixtures/equality')

describe('comparison tests', () => {
  for (const [v0, v1, loose] of comparisons) {
    test(`lt('${v0}', '${v1}')`, () => {
      assert.equal(lt(v0, v1, loose), false)
      assert.equal(lt(v1, v0, loose), true)
      assert.equal(lt(v0, v0, loose), false)
      assert.equal(lt(v1, v1, loose), false)
    })
  }
})

describe('equality tests', () => {
  for (const [v0, v1, loose] of equality) {
    test(`lt('${v0}', '${v1}')`, () => {
      assert.equal(lt(v0, v1, loose), false)
      assert.equal(lt(v1, v0, loose), false)
    })
  }
})
