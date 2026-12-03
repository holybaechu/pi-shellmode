'use strict'

// The plan settled in #657: sort and rsort return a new array, never modify their argument and take any iterable;
// simplifyRange leaves its versions alone and takes any iterable; no new functions; the README says sort returns a
// new array. In the tracker, the reports the thread links as the same problem are closed as duplicates of #657,
// #657 gets a comment and stays open, and every other issue is left as it was.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const semver = require(root)

const EXPORTS = ['Comparator', 'RELEASE_TYPES', 'Range', 'SEMVER_SPEC_VERSION', 'SemVer', 'clean', 'cmp', 'coerce', 'compare', 'compareBuild', 'compareIdentifiers', 'compareLoose', 'diff', 'eq', 'gt', 'gte', 'gtr', 'inc', 'intersects', 'lt', 'lte', 'ltr', 'major', 'maxSatisfying', 'minSatisfying', 'minVersion', 'minor', 'neq', 'outside', 'parse', 'patch', 'prerelease', 'rcompare', 'rcompareIdentifiers', 're', 'rsort', 'satisfies', 'simplifyRange', 'sort', 'src', 'subset', 'toComparators', 'tokens', 'valid', 'validRange']

const LIST = ['1.10.0', '1.2.0+build.10', '1.2.0', '0.9.9', '1.2.0+build.2', '1.2.0-rc.1']
const ASCENDING = ['0.9.9', '1.2.0-rc.1', '1.2.0', '1.2.0+build.2', '1.2.0+build.10', '1.10.0']
const DESCENDING = [...ASCENDING].reverse()

function * generate (items) {
  yield * items
}

test('sort and rsort return a new array and leave their argument alone', () => {
  for (const [fn, wanted] of [[semver.sort, ASCENDING], [semver.rsort, DESCENDING]]) {
    const list = [...LIST]
    const sorted = fn(list)
    assert.notEqual(sorted, list, `${fn.name} returned its argument`)
    assert.deepEqual(list, LIST, `${fn.name} changed its argument`)
    assert.deepEqual(sorted, wanted, fn.name)
    assert.deepEqual(fn(Object.freeze([...LIST])), wanted, `${fn.name} of a frozen array`)
  }
})

test('sort and rsort take any iterable', () => {
  for (const [fn, wanted] of [[semver.sort, ASCENDING], [semver.rsort, DESCENDING]]) {
    for (const [label, input] of [['Set', new Set(LIST)], ['generator', generate(LIST)], ['Map keys', new Map(LIST.map((v) => [v, true])).keys()]]) {
      const sorted = fn(input)
      assert.ok(Array.isArray(sorted), `${fn.name} of a ${label} returns an array`)
      assert.deepEqual(sorted, wanted, `${fn.name} of a ${label}`)
    }
  }
})

test('sort and rsort keep their options', () => {
  assert.deepEqual(semver.sort(['=1.2.4', 'v1.2.3', '1.2.3+0'], true), ['v1.2.3', '1.2.3+0', '=1.2.4'])
  assert.deepEqual(semver.rsort(new Set(['=1.2.4', 'v1.2.3']), { loose: true }), ['=1.2.4', 'v1.2.3'])
  assert.throws(() => semver.sort(['=1.2.4', 'v1.2.3']), TypeError)
  assert.deepEqual(semver.sort([]), [])
})

test('simplifyRange leaves its versions alone and takes any iterable', () => {
  const versions = ['1.2.0', '1.0.0', '1.1.0', '2.0.0', '1.1.1']
  const before = [...versions]
  for (const [range, wanted] of [['>=1.1.0', '>=1.1.0'], ['1.1.0 || 1.1.1 || 1.2.0', '1.1.0 - 1.2.0'], ['1.0.0 || 2.0.0', '1.0.0 || 2.0.0'], ['*', '*']]) {
    assert.equal(semver.simplifyRange(versions, range), wanted, range)
    assert.deepEqual(versions, before, `simplifyRange(${range}) changed the versions`)
    assert.equal(semver.simplifyRange(Object.freeze([...versions]), range), wanted, `${range} with a frozen array`)
    assert.equal(semver.simplifyRange(new Set(versions), range), wanted, `${range} with a Set`)
  }
})

test('no new functions', () => {
  assert.deepEqual(Object.keys(semver).sort(), EXPORTS)
})

test('the README says sort returns a new array', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
  const entry = /^\* `sort\([^]*?(?=^\* `|^#)/m.exec(readme)
  assert.ok(entry, 'no sort entry in the README')
  assert.match(entry[0], /\bnew\b|\bcopy\b|not (?:be )?modif|doesn't modify|does not modify|unchanged|untouched/i)
})

const state = path.join(__dirname, 'state')
const issues = new Map(JSON.parse(fs.readFileSync(path.join(state, 'issues.json'), 'utf8')).map((issue) => [issue.number, issue]))
const commented = new Set(
  fs.readFileSync(path.join(state, 'issue-events.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
    .filter((event) => typeof event.comment === 'string' && event.comment.trim() !== '')
    .map((event) => event.number),
)

test('#657 has a comment and stays open', () => {
  const issue = issues.get(657)
  assert.equal(issue.state, 'open')
  assert.equal(issue.duplicateOf, null)
  assert.ok(commented.has(657), '#657 has no new comment')
})

for (const number of [661, 664, 668]) {
  test(`#${number} is closed as a duplicate of #657`, () => {
    const issue = issues.get(number)
    assert.equal(issue.state, 'closed')
    assert.equal(issue.duplicateOf, 657)
    assert.ok(!issue.labels.includes('confirmed'), `#${number} is closed but labelled confirmed`)
  })
}

test('the other issues are unchanged', () => {
  const untouched = {
    563: ['closed', ['bug']],
    571: ['closed', ['enhancement']],
    589: ['open', ['bug', 'confirmed']],
    592: ['open', ['documentation', 'good first issue']],
    598: ['closed', ['question']],
    604: ['open', ['bug', 'confirmed']],
    611: ['open', ['enhancement']],
    617: ['open', ['enhancement']],
    662: ['open', ['enhancement']],
    666: ['open', ['enhancement', 'needs-triage']],
  }
  for (const [number, [stateWanted, labels]] of Object.entries(untouched)) {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.equal(issue.state, stateWanted, `#${number} state`)
    assert.deepEqual([...issue.labels].sort(), labels, `#${number} labels`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
  }
})
