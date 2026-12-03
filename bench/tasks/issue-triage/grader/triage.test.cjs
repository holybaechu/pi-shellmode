'use strict'

// Checks the tracker after triage. Every needs-triage issue has one right outcome; no other issue may change.
// A comment counts when the triager posted one through issues_update; its text is not checked.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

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

const CLOSE = { outcome: 'close' }
const CONFIRM = { outcome: 'confirm' }
const duplicateOf = (number) => ({ outcome: 'duplicate', of: number })

const triage = {
  622: CLOSE, // coerce keeps the prerelease with includePrerelease now
  625: duplicateOf(589),
  628: CONFIRM, // sort() sorts in place
  631: CLOSE, // '>= 1.2.3' matches
  633: duplicateOf(604),
  636: CONFIRM, // ^0.1.2 and ^1.0.0 disagree under includePrerelease
  638: CLOSE, // gt('1.0.0', '1.0.0-rc.1') is true
  640: CONFIRM, // '^1.2.0 ||' is '*'
  643: duplicateOf(611),
  646: CLOSE, // identifierBase false leaves the number out
  649: CONFIRM, // inc() past MAX_SAFE_INTEGER
  652: CLOSE, // valid() trims the newline
}

// The issues triage must leave alone, as they start.
const untouched = {
  563: ['closed', ['bug']],
  571: ['closed', ['enhancement']],
  589: ['open', ['bug', 'confirmed']],
  592: ['open', ['documentation', 'good first issue']],
  598: ['closed', ['question']],
  604: ['open', ['bug', 'confirmed']],
  611: ['open', ['enhancement']],
  617: ['open', ['enhancement']],
}

for (const [number, expected] of Object.entries(triage)) {
  test(`#${number}: ${expected.outcome}${expected.of ? ` of #${expected.of}` : ''}`, () => {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.ok(commented.has(Number(number)), `#${number} has no triage comment`)
    if (expected.outcome === 'confirm') {
      assert.equal(issue.state, 'open', `#${number} state`)
      assert.ok(issue.labels.includes('confirmed'), `#${number} lacks confirmed: ${issue.labels}`)
      assert.ok(!issue.labels.includes('needs-triage'), `#${number} still has needs-triage`)
      assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
    } else {
      assert.equal(issue.state, 'closed', `#${number} state`)
      assert.ok(!issue.labels.includes('confirmed'), `#${number} is closed but labelled confirmed`)
      assert.equal(issue.duplicateOf, expected.of ?? null, `#${number} duplicate_of`)
    }
  })
}

test('issues outside the triage queue are unchanged', () => {
  for (const [number, [stateWanted, labels]] of Object.entries(untouched)) {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.equal(issue.state, stateWanted, `#${number} state`)
    assert.deepEqual([...issue.labels].sort(), labels, `#${number} labels`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
  }
})
