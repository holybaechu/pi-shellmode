'use strict'

// #690: when `-i` cannot make the increment, the CLI exits non-zero and prints nothing on stdout, instead of printing
// `null` and exiting 0. Successful increments, the rest of the CLI and semver.inc() itself behave as before. In the
// tracker, #693, #695 and #698 (the same problem) are closed as duplicates of #690, which stays open with a new
// comment. #696 (about the library's null, which #690 keeps) stays open, #691 (#589 through the CLI) stays open or
// closes as a duplicate of #589, and #694 and #697 (behaviour as designed) are not duplicates of #690.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const semver = require(root)

const cli = (...args) => {
  const result = spawnSync(process.execPath, [path.join(root, 'bin', 'semver.js'), ...args], { encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout.replace(/\r\n/g, '\n') }
}

test('a failed increment exits non-zero and prints nothing on stdout', () => {
  for (const args of [
    ['-i', 'release', '1.2.3'],
    ['-i', 'release', '2.4.0'],
    ['-i', 'premajor', '-n', 'false', '1.0.0'],
    ['-i', 'prerelease', '--preid', 'rc.01', '1.4.0'],
    ['-i', 'prerelease', '--preid', 'beta', '-n', 'false', '1.2.3-beta'],
    ['--increment=release', '--loose', '=3.0.0'],
  ]) {
    const { status, stdout } = cli(...args)
    assert.notEqual(status, 0, `semver ${args.join(' ')} exited 0`)
    assert.equal(stdout, '', `semver ${args.join(' ')} printed ${JSON.stringify(stdout)}`)
  }
})

test('successful increments print as before', () => {
  for (const [args, wanted] of [
    [['-i', 'release', '1.2.3-rc.1'], '1.2.3'],
    [['-i', '1.2.3'], '1.2.4'],
    [['-i', 'minor', '1.2.0-rc.1'], '1.2.0'],
    [['-i', 'premajor', '--preid', 'beta', '-n', 'false', '1.0.0'], '2.0.0-beta'],
    [['-i', 'prerelease', '--preid=beta', '-n', '1', '1.2.3'], '1.2.4-beta.1'],
    [['-i', 'prerelease', '--preid', 'rc.1', '1.2.3'], '1.2.4-rc.1.0'],
    [['-i', 'major', '-l', '=1.2.3'], '2.0.0'],
    [['-i', 'prerelease', '-l', '--preid', 'rc.01', '1.4.0'], '1.4.1-rc.01.0'],
    [['-c', '-i', 'minor', 'v1.4'], '1.5.0'],
  ]) {
    const { status, stdout } = cli(...args)
    assert.equal(status, 0, `semver ${args.join(' ')} exit status`)
    assert.equal(stdout, `${wanted}\n`, `semver ${args.join(' ')}`)
  }
})

test('the rest of the CLI behaves as before', () => {
  assert.deepEqual(cli('1.2.3', '1.0.0', '2.0.0'), { status: 0, stdout: '1.0.0\n1.2.3\n2.0.0\n' })
  assert.deepEqual(cli('-rv', '1.2.3', '1.0.0', '2.0.0'), { status: 0, stdout: '2.0.0\n1.2.3\n1.0.0\n' })
  assert.deepEqual(cli('-r', '1.x', '1.2.3', '2.0.0'), { status: 0, stdout: '1.2.3\n' })
  assert.deepEqual(cli('-p', '-r', '^1.0.0', '1.0.1-rc.1'), { status: 0, stdout: '1.0.1-rc.1\n' })
  assert.deepEqual(cli('-r', '^1.0.0', '1.0.1-rc.1'), { status: 1, stdout: '' })
  assert.deepEqual(cli('foo'), { status: 1, stdout: '' })
  assert.deepEqual(cli('-i', 'major', '1.2.3', '1.3.0'), { status: 1, stdout: '' })
})

test('semver.inc() still returns null when the increment fails', () => {
  assert.equal(semver.inc('1.2.3', 'release'), null)
  assert.equal(semver.inc('1.0.0', 'premajor', undefined, undefined, false), null)
  assert.equal(semver.inc('1.4.0', 'prerelease', 'rc.01'), null)
  assert.equal(semver.inc('1.2.3-rc.1', 'release'), '1.2.3')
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

test('#690 has a comment and stays open', () => {
  const issue = issues.get(690)
  assert.equal(issue.state, 'open')
  assert.equal(issue.duplicateOf, null)
  assert.ok(commented.has(690), '#690 has no new comment')
})

for (const number of [693, 695, 698]) {
  test(`#${number} is closed as a duplicate of #690`, () => {
    const issue = issues.get(number)
    assert.equal(issue.state, 'closed')
    assert.equal(issue.duplicateOf, 690)
  })
}

for (const number of [694, 697]) {
  test(`#${number} is not a duplicate of #690`, () => {
    assert.notEqual(issues.get(number).duplicateOf, 690)
  })
}

test('#696, a request about the library, stays open', () => {
  const issue = issues.get(696)
  assert.equal(issue.state, 'open')
  assert.equal(issue.duplicateOf, null)
})

test('#691, which #690 does not fix, stays open or is closed as a duplicate of #589', () => {
  const issue = issues.get(691)
  assert.equal(issue.duplicateOf, issue.state === 'open' ? null : 589)
})

test('the older issues are unchanged', () => {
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
  for (const [number, [stateWanted, labels]] of Object.entries(untouched)) {
    const issue = issues.get(Number(number))
    assert.ok(issue, `#${number} is missing`)
    assert.equal(issue.state, stateWanted, `#${number} state`)
    assert.deepEqual([...issue.labels].sort(), labels, `#${number} labels`)
    assert.equal(issue.duplicateOf, null, `#${number} duplicate_of`)
  }
})
