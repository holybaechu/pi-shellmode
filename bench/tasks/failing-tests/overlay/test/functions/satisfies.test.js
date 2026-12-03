'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const satisfies = require('../../functions/satisfies')
const rangeIncludes = require('../fixtures/range-include')
const rangeExcludes = require('../fixtures/range-exclude')

const opts = (options) => (options && Object.keys(options).length ? ` ${JSON.stringify(options)}` : '')

describe('range tests', () => {
  for (const [range, ver, options] of rangeIncludes) {
    test(`${range} satisfied by ${ver}${opts(options)}`, () => {
      assert.ok(satisfies(ver, range, options))
    })
  }
})

describe('negative range tests', () => {
  for (const [range, ver, options] of rangeExcludes) {
    test(`${range} not satisfied by ${ver}${opts(options)}`, () => {
      assert.ok(!satisfies(ver, range, options))
    })
  }
})

test('invalid ranges never satisfied (but do not throw)', () => {
  for (const [range, ver] of [
    ['blerg', '1.2.3'],
    ['git+https://user:password0123@github.com/foo', '123.0.0'],
    ['^1.2.3', '2.0.0-pre'],
    ['0.x', undefined],
    ['*', undefined],
  ]) {
    assert.ok(!satisfies(ver, range), `${range} not satisfied because invalid`)
  }
})
