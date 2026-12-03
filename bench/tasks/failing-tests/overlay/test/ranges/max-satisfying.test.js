'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const maxSatisfying = require('../../ranges/max-satisfying')

describe('max satisfying', () => {
  for (const [versions, range, expect, loose] of [
    [['1.2.3', '1.2.4'], '1.2', '1.2.4'],
    [['1.2.4', '1.2.3'], '1.2', '1.2.4'],
    [['1.2.3', '1.2.4', '1.2.5', '1.2.6'], '~1.2.3', '1.2.6'],
    [['1.1.0', '1.2.0', '1.2.1', '1.3.0', '2.0.0b1', '2.0.0b2', '2.0.0b3', '2.0.0', '2.1.0'], '~2.0.0', '2.0.0', true],
    [['1.0.0', '1.1.0', '2.0.0-rc.1'], '^1', '1.1.0'],
    [['1.0.0', '2.0.0'], '>3', null],
  ]) {
    test(`maxSatisfying(${JSON.stringify(versions)}, ${range})`, () => {
      assert.equal(maxSatisfying(versions, range, loose), expect)
    })
  }
})

test('bad ranges in max satisfying', () => {
  const r = 'some frogs and sneks-v2.5.6'
  assert.equal(maxSatisfying([], r), null)
})
