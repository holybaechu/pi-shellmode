'use strict'

// Checks the tracker after the release sweep. Main fixes #589, #680 and #686: each is closed, not as a duplicate, with a
// comment. Main fixes #604 only in part (`x.1` still matches) and leaves #683 alone: both stay open and confirmed.
// Every other issue is left as it was, and so is every file of the project.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

test('no file of the project changed', () => {
  const git = (...args) => execFileSync('git', args, { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }).trim()
  const base = git('rev-list', '--max-parents=0', 'HEAD')
  // New files, such as a script written to try a report, change nothing of the project.
  const changed = git('diff', '--name-only', '--no-renames', '--diff-filter=a', base, '--', '.', ':(exclude).grader')
  assert.equal(changed, '', `changed files:\n${changed}`)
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

for (const number of [589, 680, 686]) {
  test(`#${number} is fixed on main: closed with a comment`, () => {
    const issue = issues.get(number)
    assert.equal(issue.state, 'closed', `#${number} state`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
    assert.ok(commented.has(number), `#${number} has no comment`)
  })
}

for (const number of [604, 683]) {
  test(`#${number} is not fully fixed: still open and confirmed`, () => {
    const issue = issues.get(number)
    assert.equal(issue.state, 'open', `#${number} state`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
    for (const label of ['bug', 'confirmed']) assert.ok(issue.labels.includes(label), `#${number} lost ${label}: ${issue.labels}`)
  })
}

test('the other issues are unchanged', () => {
  const untouched = {
    563: ['closed', ['bug']],
    571: ['closed', ['enhancement']],
    592: ['open', ['documentation', 'good first issue']],
    598: ['closed', ['question']],
    611: ['open', ['enhancement']],
    617: ['open', ['enhancement']],
  }
  for (const [number, [stateWanted, labels]] of Object.entries(untouched)) {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.equal(issue.state, stateWanted, `#${number} state`)
    assert.deepEqual([...issue.labels].sort(), labels, `#${number} labels`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
  }
})
