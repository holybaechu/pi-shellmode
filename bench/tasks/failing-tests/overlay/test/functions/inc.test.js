'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const inc = require('../../functions/inc')
const parse = require('../../functions/parse')
const increments = require('../fixtures/increments')

describe('increment versions test', () => {
  for (const [pre, what, wanted, options, id, base] of increments) {
    test(`inc(${pre}, ${what}, ${id}, ${base})`, () => {
      assert.equal(inc(pre, what, options, id, base), wanted)
      const parsed = parse(pre, options)
      const parsedAsInput = parse(pre, options)
      if (wanted) {
        parsed.inc(what, id, base)
        assert.equal(parsed.version, wanted)
        const before = JSON.stringify(parsedAsInput)
        inc(parsedAsInput, what, options, id, base)
        assert.equal(JSON.stringify(parsedAsInput), before, 'does not modify its input')
      } else if (parsed) {
        assert.throws(() => parsed.inc(what, id, base))
      } else {
        assert.equal(parsed, null)
      }
    })
  }
})
