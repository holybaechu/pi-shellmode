'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const patch = require('../../functions/patch')

describe('patch tests', () => {
  // [range, version]
  // Version should be detectable despite extra characters
  for (const [range, version, loose] of [
    ['1.2.1', 1],
    [' 1.2.1 ', 1],
    [' 1.2.2-4 ', 2],
    [' 1.2.3-pre ', 3],
    ['v1.2.5', 5],
    [' v1.2.8 ', 8],
    ['\t1.2.13', 13],
    ['=1.2.21', 21, true],
    ['v=1.2.34', 34, true],
  ]) {
    test(`patch(${JSON.stringify(range)})`, () => {
      assert.equal(patch(range, loose), version)
    })
  }
})
