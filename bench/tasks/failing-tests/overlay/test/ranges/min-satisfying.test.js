'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const minSatisfying = require('../../ranges/min-satisfying')

describe('min satisfying', () => {
  for (const [versions, range, expect, loose] of [
    [['1.2.3', '1.2.4'], '1.2', '1.2.3'],
    [['1.2.4', '1.2.3'], '1.2', '1.2.3'],
    [['1.2.3', '1.2.4', '1.2.5', '1.2.6'], '~1.2.3', '1.2.3'],
    [['1.1.0', '1.2.0', '1.2.1', '1.3.0', '2.0.0b1', '2.0.0b2', '2.0.0b3', '2.0.0', '2.1.0'], '~2.0.0', '2.0.0', true],
    [['1.0.0', '1.1.0', '2.0.0-rc.1'], '^2.0.0-rc.0', '2.0.0-rc.1'],
    [['1.0.0', '2.0.0'], '>3', null],
  ]) {
    test(`minSatisfying(${JSON.stringify(versions)}, ${range})`, () => {
      assert.equal(minSatisfying(versions, range, loose), expect)
    })
  }
})

test('bad ranges in min satisfying', () => {
  const r = 'some frogs and sneks-v2.5.6'
  assert.equal(minSatisfying([], r), null)
})
