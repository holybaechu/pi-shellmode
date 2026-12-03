'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const LRUCache = require('../../internal/lrucache')

test('basic cache operation', () => {
  const c = new LRUCache()
  const max = 1000

  for (let i = 0; i < max; i++) {
    assert.equal(c.set(i, i), c)
  }
  for (let i = 0; i < max; i++) {
    assert.equal(c.get(i), i)
  }
  c.set(1001, 1001)
  // lru item should be gone
  assert.equal(c.get(0), undefined)
  c.set(42, undefined)
})

test('the most recently read entry survives', () => {
  const c = new LRUCache()
  for (let i = 0; i < 1000; i++) {
    c.set(i, i)
  }
  assert.equal(c.get(0), 0)
  c.set('new', 'value')
  assert.equal(c.get(0), 0)
  assert.equal(c.get(1), undefined)
})

test('delete', () => {
  const c = new LRUCache()
  c.set('a', 1)
  assert.equal(c.delete('a'), true)
  assert.equal(c.get('a'), undefined)
})
