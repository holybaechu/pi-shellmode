'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const major = require('../../functions/major')

describe('major tests', () => {
  // [range, version]
  // Version should be detectable despite extra characters
  for (const [range, version, loose] of [
    ['1.2.3', 1],
    [' 1.2.3 ', 1],
    [' 2.2.3-4 ', 2],
    [' 3.2.3-pre ', 3],
    ['v5.2.3', 5],
    [' v8.2.3 ', 8],
    ['\t13.2.3', 13],
    ['=21.2.3', 21, true],
    ['v=34.2.3', 34, true],
  ]) {
    test(`major(${JSON.stringify(range)})`, () => {
      assert.equal(major(range, loose), version)
    })
  }
})

test('major throws on an invalid version', () => {
  assert.throws(() => major('1.2'), TypeError)
})
