'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const sort = require('../../functions/sort')

test('sorting', () => {
  const list = [
    '1.2.3+1',
    '1.2.3+0',
    '1.2.3',
    '5.9.6',
    '0.1.2',
  ]
  const sorted = [
    '0.1.2',
    '1.2.3',
    '1.2.3+0',
    '1.2.3+1',
    '5.9.6',
  ]
  assert.deepEqual(sort(list), sorted)
})

test('sorting build numbers', () => {
  const list = [
    '2.0.0+build.10',
    '2.0.0+build.2',
    '2.0.0+build.1',
    '2.0.0-rc.1+build.12',
  ]
  const sorted = [
    '2.0.0-rc.1+build.12',
    '2.0.0+build.1',
    '2.0.0+build.2',
    '2.0.0+build.10',
  ]
  assert.deepEqual(sort(list), sorted)
})

test('sorting loose versions', () => {
  assert.deepEqual(sort(['=1.2.4', 'v1.2.3', '1.2.5'], true), ['v1.2.3', '=1.2.4', '1.2.5'])
})
