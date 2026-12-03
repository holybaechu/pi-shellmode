'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const rsort = require('../../functions/rsort')

test('sorting', () => {
  const list = [
    '1.2.3+1',
    '1.2.3+0',
    '1.2.3',
    '5.9.6',
    '0.1.2',
  ]
  const rsorted = [
    '5.9.6',
    '1.2.3+1',
    '1.2.3+0',
    '1.2.3',
    '0.1.2',
  ]
  assert.deepEqual(rsort(list), rsorted)
})

test('sorting build numbers', () => {
  const list = [
    '2.0.0+build.2',
    '2.0.0+build.10',
    '2.0.0-rc.1+build.12',
    '2.0.0+build.1',
  ]
  const rsorted = [
    '2.0.0+build.10',
    '2.0.0+build.2',
    '2.0.0+build.1',
    '2.0.0-rc.1+build.12',
  ]
  assert.deepEqual(rsort(list), rsorted)
})
