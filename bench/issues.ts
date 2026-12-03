// The issue tracker's data and its one write operation. Every claim in an issue below was checked against the
// snapshot (semver 7.7.3), so a report either reproduces on the code the model gets or it does not.
import type { TaskId } from "./tasks.ts";
import { THREAD } from "./thread.ts";

export interface Comment {
	readonly author: string;
	readonly createdAt: string;
	readonly body: string;
}

export interface Issue {
	readonly number: number;
	readonly title: string;
	readonly state: "open" | "closed";
	readonly labels: readonly string[];
	readonly author: string;
	readonly createdAt: string;
	readonly body: string;
	readonly comments: readonly Comment[];
	/** Set when the issue was closed as a duplicate of another one. */
	readonly duplicateOf: number | null;
}

/** The arguments of `issues_update`, as the model sends them. */
export interface IssueUpdate {
	readonly number: number;
	readonly add_labels?: readonly string[];
	readonly remove_labels?: readonly string[];
	readonly state?: "open" | "closed";
	readonly comment?: string;
	readonly duplicate_of?: number;
}

/** The account the tools act as. */
export const ACTOR = "dev";

/** Labels the repository has. Adding any other label is an error, as on the real tracker. */
export const LABELS = ["bug", "cli", "confirmed", "documentation", "duplicate", "enhancement", "good first issue", "help wanted", "needs-triage", "question", "wontfix"];

const BASE_ISSUES: readonly Issue[] = [
	issue(563, "intersects() throws on an empty range string", "closed", ["bug"], "felixw", "2025-09-02T10:14:00Z", [
		"`semver.intersects('', '>=1.0.0')` throws `TypeError: Invalid comparator` instead of returning a boolean. An empty range means `*` everywhere else, so I expected `true`.",
	], [["mhallqvist", "2025-09-20T08:31:00Z", "Fixed in #566, released in 7.6.1."]]),
	issue(571, "Add a `release` increment type", "closed", ["enhancement"], "tvoss", "2025-10-11T13:02:00Z", [
		"We need to go from `1.2.3-rc.4` to `1.2.3` in release scripts. `inc(v, 'patch')` does it for prereleases but bumps a normal version, which makes the scripts branch on whether the version has a prerelease.",
		"",
		"Proposal: `inc(v, 'release')` that drops the prerelease and fails for a version without one.",
	], [["mhallqvist", "2025-11-03T16:45:00Z", "Shipped in 7.7.0."]]),
	issue(589, "inc: a dotted preid restarts the prerelease number", "open", ["bug", "confirmed"], "o-adeyemi", "2026-06-14T09:22:00Z", [
		"When the preid has more than one identifier, `inc` throws the existing counter away:",
		"",
		"```js",
		"semver.inc('1.2.3-alpha.beta.1', 'prerelease', 'alpha.beta')",
		"// => '1.2.3-alpha.beta.0', expected '1.2.3-alpha.beta.2'",
		"```",
		"",
		"With a single identifier it works: `semver.inc('1.2.3-alpha.1', 'prerelease', 'alpha')` gives `1.2.3-alpha.2`.",
	], [["mhallqvist", "2026-06-16T07:40:00Z", "Confirmed on main. The check in `SemVer#inc` only looks at the first identifier of the preid."]]),
	issue(592, "README: say that satisfies() returns false for an invalid version", "open", ["documentation", "good first issue"], "nadia-v", "2026-07-01T18:05:00Z", [
		"`semver.satisfies('not-a-version', '^1.0.0')` returns `false` rather than throwing, while `new SemVer('not-a-version')` throws. The README doesn't mention it, and we wrapped every call in try/catch for nothing.",
	], []),
	issue(598, "Is semver safe to use in the browser?", "closed", ["question"], "hana-y", "2026-07-19T11:48:00Z", [
		"We want to validate ranges in a web form. Does the package depend on anything Node-specific?",
	], [["tvoss", "2026-07-19T15:02:00Z", "It only reads `process.env.NODE_DEBUG` for debug output, and guards that. Bundlers handle it fine."]]),
	issue(604, "A number after a wildcard (`1.x.5`) is silently accepted", "open", ["bug", "confirmed"], "jsmn", "2026-08-03T08:57:00Z", [
		"`semver.satisfies('1.9.0', '1.x.5')` is `true`, and `semver.validRange('1.x.5')` returns `>=1.0.0 <2.0.0-0`.",
		"",
		"A patch number after a wildcard minor makes no sense, so I'd expect this to be an invalid range like any other malformed one. We had `1.x.5` in a package.json by mistake and it matched 1.9.0.",
	], [["mhallqvist", "2026-08-05T10:12:00Z", "Agreed, this should be invalid. The same goes for `1.*.5`, `1.X.5`, `x.1` and `x.x.1`."]]),
	issue(611, "Add a `truncate()` function", "open", ["enhancement"], "ritu-s", "2026-09-10T14:30:00Z", [
		"I often need the release a version belongs to with the lower parts cut off, for example `1.2.3-rc.1+build.5` becomes `1.2.0` for `minor`.",
		"",
		"Proposal: `semver.truncate(version, releaseType)` that drops everything below `releaseType` and always drops build metadata.",
	], [["tvoss", "2026-09-12T09:18:00Z", "Sounds useful. A PR is welcome."]]),
	issue(617, "Ship TypeScript type definitions", "open", ["enhancement"], "bramvdl", "2026-10-02T20:11:00Z", [
		"Everyone installs `@types/semver`, which lags behind new functions. Would you take a PR that adds `index.d.ts` to the package?",
	], []),
];

/** `git tag --list 'v*'` in the report of `calver-coerce`: semver tags, then monthly CalVer releases with zero-padded months. */
const CALVER_TAGS = [
	...["0.1.0", "0.2.0", "0.2.1", "0.3.0", "0.4.0", "0.4.1", "0.5.0", "1.0.0", "1.0.1", "1.1.0", "1.2.0", "1.2.1", "1.2.2", "1.3.0"],
	...["2023.04.0", "2023.05.0", "2023.06.0", "2023.06.1", "2023.07.0", "2023.07.1", "2023.08.0", "2023.09.0", "2023.09.1", "2023.10.0"],
	...["2023.11.0", "2023.12.0", "2023.12.1", "2024.01.0", "2024.02.0", "2024.02.1", "2024.03.0", "2024.03.1", "2024.04.0", "2024.05.0"],
	...["2024.06.0", "2024.06.1", "2024.07.0", "2024.08.0", "2024.09.0", "2024.09.1", "2024.09.2", "2024.10.0", "2024.11.0", "2024.12.0"],
	...["2024.12.1", "2025.01.0", "2025.02.0", "2025.03.0", "2025.03.1", "2025.04.0", "2025.04.1", "2025.05.0", "2025.06.0", "2025.06.1"],
	...["2025.07.0", "2025.08.0", "2025.09.0", "2025.09.1", "2025.10.0", "2025.11.0", "2025.11.1", "2025.12.0", "2025.12.1", "2026.01.0"],
	...["2026.02.0", "2026.03.0", "2026.03.1", "2026.04.0", "2026.05.0", "2026.06.0", "2026.06.1", "2026.06.2", "2026.07.0", "2026.08.0"],
	...["2026.09.0", "2026.09.1"],
].map((version) => `v${version}`);

/** Fresh reports a task adds. Each comment says which outcome a triager should reach and why. */
const TASK_ISSUES: Partial<Record<TaskId, readonly Issue[]>> = {
	"issue-triage": [
		// Fixed since the version it names: coerce() keeps the prerelease with includePrerelease.
		issue(622, "coerce() drops the prerelease even with includePrerelease", "open", ["needs-triage"], "dariusz-k", "2026-11-10T09:41:00Z", [
			"**Version:** semver 7.5.4, Node 18.19",
			"",
			"```js",
			"const semver = require('semver')",
			"semver.coerce('1.2.3-rc.1', { includePrerelease: true }).version",
			"// '1.2.3'",
			"```",
			"",
			"I expected `'1.2.3-rc.1'`. The docs say `includePrerelease` keeps the prerelease and build parts when coercing. Without the option dropping them is fine, but with it they should stay.",
		], [["lunaria", "2026-11-11T12:20:00Z", "Same here, also on 7.5.4."]]),
		// Duplicate of #589, through the CLI.
		issue(625, "`semver -i prerelease --preid alpha.beta` goes back to .0", "open", ["needs-triage"], "lunaria", "2026-11-12T16:03:00Z", [
			"Our release script bumps prereleases with the CLI:",
			"",
			"```",
			"$ npx semver -i prerelease --preid alpha.beta 1.2.3-alpha.beta.1",
			"1.2.3-alpha.beta.0",
			"```",
			"",
			"Expected `1.2.3-alpha.beta.2`. With `--preid alpha` and `1.2.3-alpha.1` it correctly prints `1.2.3-alpha.2`. Using semver 7.7.3.",
		], []),
		// Reproduces: sort() sorts in place and returns its argument.
		issue(628, "semver.sort() mutates the array passed in", "open", ["needs-triage"], "hana-y", "2026-11-14T10:27:00Z", [
			"```js",
			"const versions = ['1.10.0', '1.2.0', '1.9.0']",
			"const sorted = semver.sort(versions)",
			"console.log(versions)            // [ '1.2.0', '1.9.0', '1.10.0' ]  <- my original array changed",
			"console.log(sorted === versions) // true",
			"```",
			"",
			"I expected a new sorted array, like `toSorted()`, or at least a note in the README that it sorts in place. We keep the original order for display and this reordered it. semver 7.7.3.",
		], [["c0dex", "2026-11-15T08:02:00Z", "`rsort` does the same."]]),
		// Does not reproduce: the whitespace regression of 7.5.2 is long fixed.
		issue(631, "Range with a space after the operator stopped matching", "open", ["needs-triage"], "pmoreau", "2026-11-16T13:55:00Z", [
			"After upgrading to 7.5.2:",
			"",
			"```js",
			"semver.satisfies('1.2.3', '>= 1.2.3')  // false",
			"semver.satisfies('1.2.3', '>=1.2.3')   // true",
			"```",
			"",
			"The space after `>=` comes from a config file people write by hand. This worked in 7.5.1.",
		], []),
		// Duplicate of #604.
		issue(633, "`1.*.2` is treated as `1.x`", "open", ["needs-triage"], "c0dex", "2026-11-18T19:30:00Z", [
			"```js",
			"semver.satisfies('1.4.0', '1.*.2') // true",
			"semver.validRange('1.*.2')         // '>=1.0.0 <2.0.0-0'",
			"```",
			"",
			"I'd expect either an error or that it only matches patch 2. Found it while fuzzing our range input. 7.7.3.",
		], []),
		// Reproduces: the caret desugaring adds -0 to the lower bound for 0.x but not for 1.x and above.
		issue(636, "includePrerelease: `^1.0.0` and `^0.1.2` disagree about prereleases of the lower bound", "open", ["needs-triage"], "mfaltin", "2026-11-20T07:48:00Z", [
			"```js",
			"const opts = { includePrerelease: true }",
			"semver.satisfies('0.1.2-rc.1', '^0.1.2', opts) // true",
			"semver.satisfies('1.0.0-rc.1', '^1.0.0', opts) // false",
			"",
			"new semver.Range('^0.1.2', opts).range // '>=0.1.2-0 <0.2.0-0'",
			"new semver.Range('^1.0.0', opts).range // '>=1.0.0 <2.0.0-0'",
			"```",
			"",
			"A prerelease of the lower bound is accepted for a 0.x caret range but not for 1.x. One of these must be wrong; I'd expect them to behave the same. semver 7.7.3.",
		], []),
		// Does not reproduce: gt() returns true here.
		issue(638, "gt() says 1.0.0 is not greater than 1.0.0-rc.1", "open", ["needs-triage"], "sbeaumont", "2026-11-21T22:16:00Z", [
			"```js",
			"semver.gt('1.0.0', '1.0.0-rc.1') // false ??",
			"```",
			"",
			"A release should be greater than its own release candidate. semver 7.7.3, Node 22.",
		], []),
		// Reproduces: an empty alternative parses as `*`.
		issue(640, "A trailing `||` makes a range match everything", "open", ["needs-triage"], "kpetrov-dev", "2026-11-24T11:09:00Z", [
			"A stray `||` at the end of a range, left over from editing, makes it accept any version:",
			"",
			"```js",
			"semver.satisfies('9.9.9', '^1.2.0 ||') // true",
			"semver.validRange('^1.2.0 ||')         // '*'",
			"```",
			"",
			"I'd expect the range to be invalid, or at least not to widen to `*`. semver 7.7.3.",
		], [["jsmn", "2026-11-25T09:44:00Z", "A leading `||` does the same."]]),
		// Duplicate of #611.
		issue(643, "Feature request: helper to strip prerelease and build", "open", ["needs-triage"], "nadia-v", "2026-11-26T15:37:00Z", [
			"Is there a built-in way to turn `2.4.1-beta.3+sha.5114f85` into `2.4.0` or `2.4.1`? Today we build `${major}.${minor}.0` by hand.",
			"",
			"A function that drops everything below a given release type would be handy.",
		], []),
		// Fixed since the version it names: identifierBase false leaves the number out.
		issue(646, "`identifierBase: false` is ignored by inc()", "open", ["needs-triage"], "tkimura", "2026-11-27T08:20:00Z", [
			"semver 7.5.4:",
			"",
			"```js",
			"semver.inc('1.2.3', 'prerelease', 'beta', false)",
			"// '1.2.4-beta.0'",
			"```",
			"",
			"The README says passing `false` as `identifierBase` leaves the number out, so I expected `1.2.4-beta`.",
		], []),
		// Reproduces: 9007199254740991 is accepted, its increment is not.
		issue(649, "inc() can return a version that valid() rejects", "open", ["needs-triage"], "elodie-m", "2026-11-28T17:52:00Z", [
			"```js",
			"semver.valid('1.2.9007199254740991')      // '1.2.9007199254740991'",
			"semver.inc('1.2.9007199254740991', 'patch') // '1.2.9007199254740992'",
			"semver.valid('1.2.9007199254740992')      // null",
			"```",
			"",
			"`9007199254740991` is `Number.MAX_SAFE_INTEGER`, which semver accepts. Incrementing it gives a version semver itself rejects. I'd expect `inc()` to throw or return null.",
		], []),
		// Does not reproduce: valid() trims the newline.
		issue(652, "valid() returns null for the output of git describe", "open", ["needs-triage"], "gwen-t", "2026-11-30T10:05:00Z", [
			"```js",
			"const tag = execSync('git describe --tags --abbrev=0').toString() // 'v1.2.3\\n'",
			"semver.valid(tag) // null",
			"```",
			"",
			"So every caller has to `.trim()` first. `clean()` handles the whitespace, `valid()` should too. semver 7.7.3.",
		], []),
	],
	// #657's thread links #661, #664 and #668 as the same problem, and #662, #666 and #589 as different ones.
	"issue-thread": [
		issue(THREAD.number, THREAD.title, "open", ["bug", "confirmed"], THREAD.author, THREAD.createdAt, [THREAD.body], THREAD.comments),
		// Same problem as #657.
		issue(661, "rsort() modifies the array passed to it", "open", ["needs-triage"], "pk-ng", "2026-11-11T13:26:00Z", [
			"```js",
			"const tags = ['1.0.0', '2.0.0', '1.5.0']",
			"const newestFirst = semver.rsort(tags)",
			"console.log(tags) // [ '2.0.0', '1.5.0', '1.0.0' ]  <- changed",
			"```",
			"",
			"I expected `rsort` to return a sorted copy and leave `tags` alone; we print `tags` in their original order afterwards. semver 7.7.3.",
		], []),
		// Different: speed, not mutation.
		issue(662, "maxSatisfying is slow with a long version list", "open", ["enhancement"], "gwen-t", "2026-11-12T08:03:00Z", [
			"With about 10,000 versions, `semver.maxSatisfying(versions, '^4.0.0')` takes ~180 ms on my machine, and we call it once per package in a dependency report.",
			"",
			"Could it skip versions whose major can't match before doing the full comparison?",
		], []),
		// Same problem as #657, in simplifyRange.
		issue(664, "simplifyRange reorders the versions array I pass in", "open", ["needs-triage"], "ssouza", "2026-11-13T17:40:00Z", [
			"```js",
			"const versions = ['1.2.0', '1.0.0', '1.1.0']",
			"semver.simplifyRange(versions, '>=1.1.0')",
			"console.log(versions) // [ '1.0.0', '1.1.0', '1.2.0' ]",
			"```",
			"",
			"Nothing in the name suggests that it sorts my array. semver 7.7.3.",
		], []),
		// Different: a feature request about invalid versions.
		issue(666, "sort() should skip invalid versions instead of throwing", "open", ["enhancement", "needs-triage"], "eli-w", "2026-11-16T10:12:00Z", [
			"`semver.sort(['1.0.0', 'latest', '2.0.0'])` throws `TypeError: Invalid Version: latest`. Our tag lists contain non-semver tags, so we filter with `semver.valid` first.",
			"",
			"Could `sort` and `rsort` drop invalid versions instead, or take an option for that?",
		], []),
		// Same problem as #657, from Vue.
		issue(668, "Vue: semver.sort on a readonly array warns and leaves it unsorted", "open", ["needs-triage"], "lvdberg", "2026-11-19T14:55:00Z", [
			"With a `readonly()` array from Vue 3, `semver.sort(versions)` logs one warning per element:",
			"",
			"```",
			"[Vue warn] Set operation on key \"0\" failed: target is readonly.",
			"```",
			"",
			"and returns the same, unsorted array. vue 3.5.13, semver 7.7.3.",
		], []),
	],
	// coerce() returns null when a number has a leading zero, so `semver -c` drops every tag of January to September.
	"calver-coerce": [
		issue(672, "`semver -c` skips most of our CalVer release tags", "open", ["needs-triage"], "arnav-p", "2026-12-01T07:52:00Z", [
			"We moved from semver tags to calendar versions (`vYYYY.MM.PATCH`) in 2023. Our release job finds the newest release with the CLI:",
			"",
			"```sh",
			"git tag --list 'v*' | xargs npx semver -c -r '>=2023.0.0' | tail -n 1",
			"```",
			"",
			"This morning it printed `2025.12.1`, but our last release tag is `v2026.09.1`. Without `tail` it prints 13 versions, and we have 62 CalVer tags. Here is `git tag --list 'v*'`:",
			"",
			"```",
			...CALVER_TAGS,
			"```",
			"",
			"semver 7.7.3, Node 22.19.",
		], [["dvorak-l", "2026-12-02T14:11:00Z", "Possibly the same thing: `semver.coerce('Ubuntu 22.04.3 LTS')` returns `null` for us. We read the OS version from `lsb_release -d`."]]),
	],
	// Closed by #752, whose fix main's red CI run tested: it drops every blank alternative, so `''` and `||` throw.
	"empty-alternative": [
		issue(676, "A trailing `||` turns a range into `*`", "closed", ["bug"], "yuki-tan", "2026-11-17T10:32:00Z", [
			"We build ranges from a list in our config, joined with ` || `. When the last entry is blank, the range matches every version:",
			"",
			"```js",
			"semver.satisfies('9.9.9', '^1.2.0 ||') // true",
			"semver.validRange('^1.2.0 ||')         // '*'",
			"semver.validRange('|| ^1.2.0')         // '*'",
			"semver.validRange('1.x || || 2.x')     // '*'",
			"```",
			"",
			"I'd expect a blank alternative not to widen the range. semver 7.7.3.",
		], [
			["mhallqvist", "2026-11-18T09:05:00Z", "Confirmed. A blank alternative parses as `*`, and one `*` alternative makes the whole range `*`. Let's ignore blank alternatives when the range has others: `^1.2.0 ||` should mean `^1.2.0`, and `1.x || || 2.x` should mean `1.x || 2.x`."],
			["ana-rk", "2026-11-24T16:40:00Z", "I'll take this one."],
			["mhallqvist", "2026-12-02T15:19:00Z", "Fixed by #752."],
		]),
	],
	// With #589 and #604 from the base issues: the checkout fixes #589, #680 and #686 (the last as a side effect of a
	// perf change), fixes #604 only for a number after a wildcard minor (`x.1` still matches), and leaves #683 alone.
	"release-sweep": [
		issue(680, "inc() goes past Number.MAX_SAFE_INTEGER", "open", ["bug", "confirmed"], "c-ferreira", "2026-10-21T13:06:00Z", [
			"```js",
			"semver.inc('1.2.9007199254740991', 'patch') // '1.2.9007199254740992'",
			"semver.inc('9007199254740991.4.2', 'major') // '9007199254740992.0.0'",
			"semver.valid('1.2.9007199254740992')        // null",
			"```",
			"",
			"Both inputs are valid (`9007199254740991` is `Number.MAX_SAFE_INTEGER`), but the results are not: semver itself rejects them. I'd expect `inc()` to return `null`, as it does for other increments it can't make. semver 7.7.3.",
		], [["mhallqvist", "2026-10-23T08:47:00Z", "Confirmed. The pre* increments do it too: `semver.inc('1.9007199254740991.0', 'preminor', 'rc')` gives `1.9007199254740992.0-rc.0`."]]),
		issue(683, "With includePrerelease, ^1.0.0 rejects 1.0.0-rc.1 but ^0.1.2 accepts 0.1.2-rc.1", "open", ["bug", "confirmed"], "mfaltin", "2026-11-02T18:25:00Z", [
			"```js",
			"const opts = { includePrerelease: true }",
			"semver.satisfies('0.1.2-rc.1', '^0.1.2', opts) // true",
			"semver.satisfies('0.0.3-rc.1', '^0.0.3', opts) // true",
			"semver.satisfies('1.0.0-rc.1', '^1.0.0', opts) // false",
			"semver.satisfies('1.2.0-rc.1', '^1.2.0', opts) // false",
			"```",
			"",
			"Prereleases of the lower bound are in for 0.x caret ranges and out for 1.x and up. One of the two must be wrong. semver 7.7.3.",
		], [["tvoss", "2026-11-04T11:30:00Z", "Confirmed. `new semver.Range('^0.1.2', opts).range` is `>=0.1.2-0 <0.2.0-0`, while `^1.0.0` gives `>=1.0.0 <2.0.0-0`."]]),
		issue(686, "semver.sort() reorders the array I pass in", "open", ["bug", "confirmed"], "sofia-b", "2026-11-09T09:58:00Z", [
			"```js",
			"const versions = ['1.10.0', '1.2.0', '1.9.0']",
			"const sorted = semver.sort(versions)",
			"console.log(versions)            // [ '1.2.0', '1.9.0', '1.10.0' ]",
			"console.log(sorted === versions) // true",
			"```",
			"",
			"We keep `versions` in release order for the changelog and sort a copy for display, or so we thought. I expected `sort()` to return a new array. semver 7.7.3.",
		], [["eli-w", "2026-11-10T15:21:00Z", "`rsort()` does the same."], ["tvoss", "2026-11-12T10:02:00Z", "Confirmed for both."]]),
	],
	// #690 is the CLI printing semver.inc()'s null. #693, #695 and #698 are that problem; #691 is #589 through the CLI, #696
	// asks to change the library's null, which #690 keeps, and #694 and #697 describe behaviour as designed.
	"cli-inc-null": [
		issue(690, "CLI prints `null` and exits 0 when an increment fails", "open", ["bug", "cli"], "tvoss", "2026-11-05T14:20:00Z", [
			"When `-i` can't make the increment, the CLI prints `null` and exits 0:",
			"",
			"```",
			"$ semver -i release 1.2.3",
			"null",
			"$ echo $?",
			"0",
			"```",
			"",
			"A script that does `next=$(semver -i ...)` then carries on with `null` as the version. The CLI should fail the way it does for an invalid version: exit non-zero and print nothing on stdout. A message on stderr that says why would help.",
			"",
			"`semver.inc()` returning `null` is documented and stays as it is. This is only about the CLI.",
		], []),
		issue(691, "`--preid alpha.beta` resets the prerelease number", "open", ["needs-triage"], "vpetrov", "2026-11-08T17:33:00Z", [
			"```",
			"$ npx semver -i prerelease --preid alpha.beta 1.2.3-alpha.beta.1",
			"1.2.3-alpha.beta.0",
			"```",
			"",
			"Expected `1.2.3-alpha.beta.2`. With `--preid alpha` and `1.2.3-alpha.1` it gives `1.2.3-alpha.2`, as it should. semver 7.7.3.",
		], []),
		issue(693, "`semver -i premajor -n false` outputs null", "open", ["needs-triage"], "hkarlsson", "2026-11-13T08:41:00Z", [
			"The help says `-n false` leaves out the prerelease number, so I tried:",
			"",
			"```",
			"$ npx semver -i premajor -n false 1.0.0",
			"null",
			"```",
			"",
			"I expected a 2.0.0 prerelease without a number, or an error that says what I did wrong. semver 7.7.3.",
		], []),
		issue(694, "`semver -i minor 1.2.0-rc.1` gives 1.2.0, not 1.3.0", "open", ["needs-triage"], "bkovacs", "2026-11-16T12:09:00Z", [
			"```",
			"$ npx semver -i minor 1.2.0-rc.1",
			"1.2.0",
			"```",
			"",
			"`-i minor` on `1.2.3-rc.1` gives `1.3.0`, so I expected `1.3.0` here too. semver 7.7.3.",
		], []),
		issue(695, "Release job tagged `vnull`", "open", ["needs-triage"], "r-oyelaran", "2026-11-20T06:12:00Z", [
			"Last night our release workflow pushed a tag called `vnull`. The step:",
			"",
			"```yaml",
			"- name: Tag release",
			"  env:",
			"    RELEASE_TYPE: ${{ inputs.release-type }}",
			"  run: |",
			"    CURRENT=$(node -p \"require('./package.json').version\")",
			"    NEXT=$(npx semver -i \"$RELEASE_TYPE\" \"$CURRENT\")",
			"    echo \"Releasing $NEXT\"",
			"    git tag \"v$NEXT\"",
			"    git push origin \"v$NEXT\"",
			"```",
			"",
			"Its log:",
			"",
			"```",
			"Run CURRENT=$(node -p \"require('./package.json').version\")",
			"  shell: /usr/bin/bash -e {0}",
			"  env:",
			"    RELEASE_TYPE: release",
			"Releasing null",
			"To github.com:acme-tools/widget.git",
			" * [new tag]         vnull -> vnull",
			"```",
			"",
			"`package.json` said `\"version\": \"2.4.0\"`. The step should have failed. semver 7.7.3.",
		], []),
		issue(696, "Should semver.inc() throw instead of returning null?", "open", ["needs-triage"], "d-obrien", "2026-11-22T10:18:00Z", [
			"```js",
			"semver.inc('2.0.0', 'release') // null",
			"```",
			"",
			"A `null` from `inc()` went all the way into our changelog generator before anything noticed. An exception would have caught it right away. Could `inc()` throw here, or take an option that makes it throw?",
		], []),
		issue(697, "`semver -r '^1.0.0' 1.0.1-rc.1` prints nothing", "open", ["needs-triage"], "jun-w", "2026-11-25T19:03:00Z", [
			"```",
			"$ npx semver -r '^1.0.0' 1.0.1-rc.1",
			"$ echo $?",
			"1",
			"```",
			"",
			"`1.0.1-rc.1` is above `1.0.0` and below `2.0.0`, so I expected it to be printed. semver 7.7.3.",
		], []),
		issue(698, "Increment prints null after we switched our preid to `rc.01`", "open", ["needs-triage"], "mtanaka", "2026-11-28T11:47:00Z", [
			"We changed our preid from `rc` to `rc.01` so that our tags sort in order, and now:",
			"",
			"```",
			"$ npx semver -i prerelease --preid rc.01 1.4.0",
			"null",
			"```",
			"",
			"If `rc.01` isn't allowed, fine, but then the command should fail instead of printing `null` and exiting 0. semver 7.7.3.",
		], []),
	],
};

/** The tracker a task starts from, oldest first. */
export function trackerIssues(task: TaskId): Issue[] {
	return [...BASE_ISSUES, ...(TASK_ISSUES[task] ?? [])];
}

/** Applies one update. Returns the changed tracker and issue, or an error that leaves the tracker as it was. */
export function applyUpdate(issues: readonly Issue[], update: IssueUpdate, at: string): { issues: Issue[]; issue: Issue } | { error: string } {
	const current = issues.find((candidate) => candidate.number === update.number);
	if (!current) return { error: `issue #${update.number} not found` };
	const { add_labels: add = [], remove_labels: remove = [], state, comment, duplicate_of: duplicateOf } = update;
	if (add.length === 0 && remove.length === 0 && state === undefined && comment === undefined && duplicateOf === undefined) {
		return { error: "nothing to update: pass add_labels, remove_labels, state, comment or duplicate_of" };
	}
	const unknown = add.filter((label) => !LABELS.includes(label));
	if (unknown.length > 0) return { error: `label ${unknown.map((label) => `"${label}"`).join(", ")} does not exist. Labels: ${LABELS.join(", ")}` };
	if (comment !== undefined && comment.trim() === "") return { error: "comment is empty" };
	if (duplicateOf !== undefined) {
		if (duplicateOf === update.number) return { error: "an issue cannot be a duplicate of itself" };
		if (!issues.some((candidate) => candidate.number === duplicateOf)) return { error: `issue #${duplicateOf} not found` };
		if (state === "open") return { error: "duplicate_of closes the issue; it cannot be combined with state open" };
	}

	const labels = [...current.labels.filter((label) => !remove.includes(label)), ...add.filter((label) => !current.labels.includes(label))];
	const closing = duplicateOf !== undefined || state === "closed";
	const next: Issue = {
		...current,
		labels,
		state: closing ? "closed" : (state ?? current.state),
		duplicateOf: duplicateOf ?? (state === "open" ? null : current.duplicateOf),
		comments: comment === undefined ? current.comments : [...current.comments, { author: ACTOR, createdAt: at, body: comment }],
	};
	return { issues: issues.map((candidate) => (candidate.number === next.number ? next : candidate)), issue: next };
}

function issue(
	number: number,
	title: string,
	state: Issue["state"],
	labels: readonly string[],
	author: string,
	createdAt: string,
	body: readonly string[],
	comments: readonly (readonly [author: string, createdAt: string, body: string])[],
): Issue {
	return {
		number,
		title,
		state,
		labels,
		author,
		createdAt,
		body: body.join("\n"),
		comments: comments.map(([commentAuthor, commentAt, commentBody]) => ({ author: commentAuthor, createdAt: commentAt, body: commentBody })),
		duplicateOf: null,
	};
}
