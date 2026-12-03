'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const minor = require('../../functions/minor')

describe('minor tests', () => {
  // [range, version]
  // Version should be detectable despite extra characters
  for (const [range, version, loose] of [
    ['1.1.3', 1],
    [' 1.1.3 ', 1],
    [' 1.2.3-4 ', 2],
    [' 1.3.3-pre ', 3],
    ['v1.5.3', 5],
    [' v1.8.3 ', 8],
    ['\t1.13.3', 13],
    ['=1.21.3', 21, true],
    ['v=1.34.3', 34, true],
  ]) {
    test(`minor(${JSON.stringify(range)})`, () => {
      assert.equal(minor(range, loose), version)
    })
  }
})
