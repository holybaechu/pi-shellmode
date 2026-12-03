// The long tracker thread of the `issue-thread` task: #657, where users report that `sort()` modifies the array it is
// given and the maintainers settle what to do about it, with the reports the thread links to. The thread is long the
// way popular issues get: most comments are +1s, environment dumps, stack traces and workarounds. The maintainers'
// first proposal (new `sorted()` functions) is replaced by a decision two thirds of the way in, and the issues people
// link as the same problem are spread through it, next to links to issues that are not.
// Every claim about the code was checked against the snapshot (semver 7.7.3).

/** `[author, createdAt, body]`, as `issues.ts` builds comments. */
export type CommentSpec = readonly [author: string, createdAt: string, body: string];

/** A seeded generator, so the thread is the same in every run. */
function random(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
		return state / 2_147_483_648;
	};
}

const next = random(657);
const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;

const USERS = [
	"jmarlow", "sofia-r", "tkd-dev", "brenna-o", "yhamada", "carlosm", "nikolai-p", "deepa-s", "owenb", "lucie-f",
	"amir-k", "jo-schmitt", "rkaur", "felipe-dm", "hwang-j", "emeka-o", "ilse-v", "marta-g", "ravi-n", "chloe-w",
	"pavel-z", "aisha-b", "gtorres", "noa-l", "ben-h", "kasia-m", "dmitri-v", "sunny-x", "olu-a", "erin-q",
];

const SHORT = [
	"+1",
	"Same here.",
	"Same problem here with Redux Toolkit.",
	"Hit this today with Immer's auto-freeze.",
	"Subscribing.",
	"👍",
	"Same on Node 20.",
	"Also seeing this with Pinia.",
	"Thanks for the workaround, `[...versions]` did it for us.",
	"+1, this bit us in our release dashboard.",
	"Same with zustand and its immer middleware.",
	"Can confirm on 7.7.3.",
	"Same here on 7.6.3, so it's not new.",
	"We see this in unit tests, where our fixtures are frozen.",
	"Following.",
	"+1 from the Electron side.",
	"same",
	"Ran into this in a Jest test that freezes its fixtures.",
	"Me too. Spreading before the sort works around it.",
	"This one cost us an afternoon. +1",
	"Same with MobX strict mode.",
	"Hit it in a Svelte store as well.",
	"Seeing it with RTK Query cache data too.",
	"+1, our CLI's `--list` output changed order after a refactor because of this.",
	"Thanks for confirming, we'll copy the array for now.",
	"Same here, worked around it with `slice()`.",
	"Yep, can reproduce.",
	"Same issue in our Next.js app (server components freeze props in dev).",
];

const LATE = [
	"Any update on this?",
	"Is there a release with this yet?",
	"Bumping, still hitting this on 7.7.3.",
	"+1, waiting for 7.8.0.",
	"Is anyone working on the PR?",
	"Still happens on 7.7.3 for us.",
	"Looking forward to the fix!",
	"Would love to see this land.",
];

const STATE_LIBS = [
	["@reduxjs/toolkit", ["2.2.7", "2.3.0", "2.4.0", "2.5.0"]],
	["immer", ["10.0.3", "10.1.1"]],
	["zustand", ["4.5.5", "5.0.1", "5.0.2"]],
	["pinia", ["2.2.6", "2.3.0"]],
	["vue", ["3.4.38", "3.5.12", "3.5.13"]],
	["mobx", ["6.13.1", "6.13.5"]],
] as const;
const NODES = ["v18.20.4", "v20.17.0", "v20.18.1", "v22.9.0", "v22.11.0", "v22.12.0", "v23.3.0"];
const SYSTEMS = ["macOS 15.1", "macOS 14.7", "Ubuntu 24.04", "Ubuntu 22.04", "Windows 11 23H2", "Debian 12", "Alpine 3.20 (Docker)"];
const SEMVERS = ["7.6.3", "7.7.1", "7.7.2", "7.7.3", "7.7.3", "7.7.3"];

function environment(): string {
	const [lib, versions] = pick(STATE_LIBS);
	const semver = pick(SEMVERS);
	if (next() < 0.45) {
		const intro = pick(["Same error here.", "Same here, environment below.", "Also happening for us:", "Seeing the same thing.", "Same."]);
		return [intro, "", "```", `semver: ${semver}`, `node: ${pick(NODES)}`, `os: ${pick(SYSTEMS)}`, `${lib}: ${pick(versions)}`, "```"].join("\n");
	}
	const app = pick(["web", "dashboard", "release-tool", "console", "admin-ui", "deploy-bot"]);
	const tree = [
		`${app}@${1 + Math.floor(next() * 4)}.${Math.floor(next() * 20)}.0 /home/${pick(USERS)}/src/${app}`,
		`├── ${lib}@${pick(versions)}`,
		...pick([
			["├─┬ @typescript-eslint/parser@8.15.0", "│ └─┬ @typescript-eslint/typescript-estree@8.15.0", `│   └── semver@${semver} deduped`],
			["├─┬ eslint-plugin-import@2.31.0", "│ └── semver@6.3.1"],
			["├─┬ @babel/core@7.26.0", "│ └── semver@6.3.1", "├─┬ @babel/preset-env@7.26.0", "│ └── semver@6.3.1"],
			["├─┬ jest-snapshot@29.7.0", `│ └── semver@${semver} deduped`, "├─┬ make-dir@4.0.0", `│ └── semver@${semver} deduped`],
		]),
		`└── semver@${semver}`,
	];
	const intro = pick([
		"Same here. `npm ls semver` in case it matters:",
		"We only have the one copy of semver, so it's not a duplicate-install thing:",
		"Seeing it too:",
		"Same error. Our tree:",
	]);
	return [intro, "", "```", "$ npm ls semver", ...tree, "```", "", `Node ${pick(NODES)} on ${pick(SYSTEMS)}.`].join("\n");
}

const APP_FRAMES = [
	["selectSortedVersions", "src/features/releases/selectors.ts"],
	["useVersionOptions", "src/hooks/useVersionOptions.ts"],
	["VersionPicker", "src/components/VersionPicker.tsx"],
	["latestStable", "src/lib/releases.ts"],
	["buildChangelog", "scripts/changelog.mjs"],
	["renderReleaseTable", "src/pages/releases/table.tsx"],
	["computeUpgradePath", "src/upgrade/path.ts"],
	["listTags", "src/git/tags.js"],
	["selectTimeline", "src/store/timeline.ts"],
	["toOptions", "src/forms/versionSelect.ts"],
	["ReleaseNotes", "src/components/ReleaseNotes.tsx"],
	["resolveChannel", "src/update/channels.ts"],
] as const;

const LIBRARY_STACKS = [
	[
		"memoized (node_modules/reselect/dist/reselect.mjs:528:28)",
		"selector (node_modules/reselect/dist/reselect.mjs:641:26)",
		"memoizedSelector (node_modules/use-sync-external-store/cjs/use-sync-external-store-with-selector.development.js:96:22)",
		"mountSyncExternalStore (node_modules/react-dom/cjs/react-dom.development.js:16799:20)",
		"renderWithHooks (node_modules/react-dom/cjs/react-dom.development.js:15486:18)",
		"mountIndeterminateComponent (node_modules/react-dom/cjs/react-dom.development.js:20103:13)",
		"beginWork (node_modules/react-dom/cjs/react-dom.development.js:21626:16)",
	],
	[
		"mountMemo (node_modules/react-dom/cjs/react-dom.development.js:16406:19)",
		"Object.useMemo (node_modules/react-dom/cjs/react-dom.development.js:16851:16)",
		"useMemo (node_modules/react/cjs/react.development.js:1650:21)",
		"renderWithHooks (node_modules/react-dom/cjs/react-dom.development.js:15486:18)",
		"updateFunctionComponent (node_modules/react-dom/cjs/react-dom.development.js:19617:20)",
		"beginWork (node_modules/react-dom/cjs/react-dom.development.js:21640:16)",
	],
	[
		"Proxy.get (node_modules/zustand/esm/middleware/immer.mjs:9:18)",
		"produce (node_modules/immer/dist/cjs/immer.cjs.development.js:822:21)",
		"set (node_modules/zustand/esm/vanilla.mjs:9:47)",
		"Object.refresh (src/store/releases.ts:52:7)",
		"processTicksAndRejections (node:internal/process/task_queues:105:5)",
	],
	[
		"ReactiveEffect.fn (node_modules/@vue/reactivity/dist/reactivity.cjs.js:1044:25)",
		"ReactiveEffect.run (node_modules/@vue/reactivity/dist/reactivity.cjs.js:225:19)",
		"get value (node_modules/@vue/reactivity/dist/reactivity.cjs.js:1060:27)",
		"setup (src/components/VersionSelect.vue:31:24)",
	],
	[
		"Object.<anonymous> (test/releases.test.ts:44:20)",
		"Promise.then.completed (node_modules/jest-circus/build/utils.js:298:28)",
		"new Promise (<anonymous>)",
		"callAsyncCircusFn (node_modules/jest-circus/build/utils.js:231:10)",
		"_callCircusTest (node_modules/jest-circus/build/run.js:316:40)",
		"processTicksAndRejections (node:internal/process/task_queues:105:5)",
	],
	[
		"main (scripts/release.mjs:88:31)",
		"file:///home/runner/work/app/app/scripts/release.mjs:131:1",
		"ModuleJob.run (node:internal/modules/esm/module_job:271:25)",
		"async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:547:26)",
		"async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:116:5)",
	],
] as const;

function stackTrace(): string {
	const reverse = next() < 0.3;
	const frames = [pick(APP_FRAMES), pick(APP_FRAMES)].filter((frame, index, all) => all.indexOf(frame) === index);
	const intro = pick(["Same here:", "Same stack for us:", "We get this:", "Here's ours, in case it helps:", "Identical error:", "Hit this after upgrading our state library:"]);
	const outro = pick(["", "", "", "\n\nCopying the array first fixes it.", "\n\nOnly in development builds for us.", "\n\nHappens on every render of that page."]);
	return [
		intro,
		"",
		"```",
		"TypeError: Cannot assign to read only property '0' of object '[object Array]'",
		"    at Array.sort (<anonymous>)",
		reverse ? "    at rsort (node_modules/semver/functions/rsort.js:4:38)" : "    at sort (node_modules/semver/functions/sort.js:4:37)",
		...frames.map(([name, file]) => `    at ${name} (${file}:${10 + Math.floor(next() * 180)}:${3 + Math.floor(next() * 40)})`),
		...pick(LIBRARY_STACKS).map((frame) => `    at ${frame}`),
		"```",
	].join("\n") + outro;
}

const STORIES = [
	"We render a version picker in our deploy dashboard from a list that lives in Redux. In dev the page crashed, in production the list in the store silently changed order, and a later `versions[0]` (meant to be the newest tag from the API) became the oldest. Took a while to connect the two.",
	"For anyone landing here from a search: the error message doesn't mention semver at all, you only see it in the stack. If your array comes from Redux, Immer, Vue's `readonly()` or anything else that freezes, copy it before calling `semver.sort`.",
	"Our case is a build script that reads tags with `git tag --list`, keeps them in an array we also print in the original order later, and calls `semver.rsort` to find the newest. The printed list came out reversed. Not a crash, but surprising.",
	"FWIW the TypeScript types in `@types/semver` declare `sort<T extends string | SemVer>(list: T[], ...): T[]`, which reads like it returns a new array. That's what we assumed.",
	"Workaround we use in a few places, in case it's useful:\n\n```js\nconst sortVersions = (versions) => semver.sort(Array.from(versions))\n```\n\nIt also takes care of Sets.",
	"In Vue 3 you don't get an exception, just a console warning per element (`Set operation on key \"0\" failed: target is readonly.`), and the array stays unsorted, so our dropdown showed versions in API order. Spreading first fixed it.",
	"I checked older versions out of curiosity: 5.x and 6.x behaved the same way, so this has been in-place forever. Still surprising.",
	"We hit this in a Jest snapshot test: the fixture array was shared between tests and got sorted by the first one, so the second test's snapshot depended on test order. Freezing the fixture is how we found out it was semver.",
	"Small repro without any framework:\n\n```js\n'use strict'\nconst semver = require('semver')\nsemver.sort(Object.freeze(['1.10.0', '1.9.0']))\n// TypeError: Cannot assign to read only property '0' of object '[object Array]'\n```",
	"For what it's worth, I'd be fine with either fix as long as it's documented. The current README just says it \"returns a sorted array of versions\", which made us assume it's a copy.",
	"Our monorepo tool keeps package versions in a `Map` and we call `semver.rsort([...map.keys()])`. Works, but taking an iterable directly would be nice.",
	"We use `semver.sort` in a GitHub Action to pick the latest release tag. The inputs come from `JSON.parse`, so nothing's frozen there, but we were bitten by the reordering in a later step that assumed API order.",
	"This is the third library this year where we got bitten by an in-place sort. We now have a lint rule that flags `.sort(` on anything that isn't a fresh copy, but it can't see into dependencies.",
	"Electron app here. The version list comes over IPC from the main process and we keep it in a frozen config object, so the renderer crashes the moment the update dialog opens.",
	"If it helps prioritise: in our codebase there are 14 call sites, and all 14 either copy first or use the return value. None of them wants the argument changed.",
	"Hm, in Safari the message is different (`Attempted to assign to readonly property.`), which made our error grouping split this into two issues. Same root cause though.",
	"We worked around it with `structuredClone(versions)` before sorting, which is heavier than needed but it's a list of 30 strings so whatever.",
	"Could the README at least say that `sort` modifies its argument until this is decided? We read it twice and assumed it returned a copy.",
	"Happens with Angular signals too if you `Object.freeze` the value you `set()`. Not specific to React.",
	"We have an internal wrapper `sortVersions()` that already copies, but people keep reaching for `semver.sort` directly because it's right there. A fix upstream would let us delete the wrapper.",
	"Note that `semver.sort` returning the same array also defeats memoization: our selector returned the input array, so React thought nothing changed when the order did.",
	"Same crash in a Remix loader where the data came from a frozen cache. Stack is basically the one above.",
];

const stories = [...STORIES];

function noise(count: number): string[] {
	return Array.from({ length: count }, () => {
		const roll = next();
		if (roll < 0.3) return pick(SHORT);
		if (roll < 0.5) return environment();
		if (roll < 0.8 || stories.length === 0) return stackTrace();
		return stories.splice(Math.floor(next() * stories.length), 1)[0]!;
	});
}

function late(count: number): string[] {
	return Array.from({ length: count }, () => (next() < 0.55 ? pick(LATE) : pick(SHORT)));
}

/** A comment by a given author, or by a user from the crowd. */
type Entry = readonly [author: string | undefined, body: string];
const crowd = (bodies: readonly string[]): Entry[] => bodies.map((body) => [undefined, body]);

const ENTRIES: readonly Entry[] = [
	[
		"tvoss",
		[
			"Reproduced. `sort` and `rsort` call `Array.prototype.sort` on the array you pass in, so they sort it in place and hand the same array back:",
			"",
			"```js",
			"const frozen = Object.freeze(['1.10.0', '1.2.0'])",
			"semver.sort(frozen) // TypeError: Cannot assign to read only property '0' ...",
			"",
			"const list = ['1.10.0', '1.2.0']",
			"semver.sort(list) === list // true, and list is now ['1.2.0', '1.10.0']",
			"```",
			"",
			"Until we decide what to do, `semver.sort([...versions])` works around it.",
		].join("\n"),
	],
	...crowd(noise(14)),
	["pk-ng", "I opened #661 for `rsort` before I found this one. Same thing: it modifies the array I pass in."],
	...crowd(noise(11)),
	["rbeltran", "Isn't this just how `Array.prototype.sort` works? It sorts in place too. I'd document it and move on."],
	[
		"j-oyelaran",
		"The difference is that nobody expects a library function called `sort(list)` that *returns* the list to also modify it. lodash's `sortBy` doesn't, and `toSorted()` was added to the language for exactly this reason.",
	],
	...crowd(noise(11)),
	[
		"mhallqvist",
		[
			"Thanks all, this is clearly hitting a lot of people. Changing what `sort` does to its argument in a 7.x release makes me nervous though: someone out there calls `semver.sort(list)` and keeps using `list`. My proposal:",
			"",
			"- leave `sort` and `rsort` as they are, and say in the README that they sort in place",
			"- add `semver.sorted(list)` and `semver.rsorted(list)`, which return a new array, like `toSorted()`",
			"",
			"Objections?",
		].join("\n"),
	],
	["owenb", "`sort` vs `sorted` is going to confuse people. Two functions that differ by two letters and one of them mutates."],
	["sofia-r", "+1 to `sorted()`, that mirrors `toSorted()` nicely."],
	["j-oyelaran", "I'd still rather fix `sort`. Does anyone actually rely on the in-place behaviour?"],
	...crowd(noise(14)),
	[
		"ana-rk",
		[
			"I ran a search over public code on GitHub for `semver.sort(` and `semver.rsort(` calls. Of the ~420 calls I went through:",
			"",
			"- 3 ignore the return value and rely on the argument being sorted afterwards",
			"- 61 already copy first (`semver.sort([...x])`, `semver.sort(x.slice())`, `Array.from`)",
			"- the rest use the return value and never look at the argument again",
			"",
			"So almost nobody relies on the in-place sort, and quite a few people already work around it.",
		].join("\n"),
	],
	...crowd(noise(8)),
	[
		"ssouza",
		"`simplifyRange` does this too! `semver.simplifyRange(versions, range)` sorts `versions` in place: it calls `versions.sort(...)` in `ranges/simplify.js`. That's even more surprising since nothing in the name says sort. I filed #664 about it yesterday.",
	],
	["tvoss", "@ssouza right, same root cause. Let's handle `simplifyRange` here as well."],
	...crowd(noise(11)),
	[
		"mtakahashi",
		"While you're in there: we keep versions in a `Set`, and `semver.sort(set)` fails with `TypeError: list.sort is not a function`. Taking any iterable would save us an `Array.from`.",
	],
	...crowd(noise(8)),
	["gwen-t", "Is #662 related? `maxSatisfying` takes forever with our 10k-version list."],
	["tvoss", "No, #662 is about speed and has nothing to do with modifying the input. Let's keep it separate."],
	...crowd(noise(17)),
	["sofia-r", "Thinking about it more, I agree with @owenb. Fixing `sort` is better than adding `sorted`."],
	...crowd(noise(14)),
	[
		"mhallqvist",
		[
			"Okay, I've changed my mind, mostly because of Ana's numbers. Tobias and I talked it through, and this is what we'll do for 7.8.0:",
			"",
			"1. `sort` and `rsort` return a new array and never modify the one you pass in. No new `sorted`/`rsorted` functions: forget my proposal above.",
			"2. Both accept any iterable of versions (an array, a `Set`, a generator), not only arrays.",
			"3. The order stays exactly as it is today (`compareBuild`, so build metadata still breaks ties), and the options argument works as before.",
			"4. `simplifyRange` gets the same treatment: it doesn't reorder the `versions` you pass in, and it accepts any iterable too.",
			"5. The README says that `sort` and `rsort` return a new sorted array.",
			"",
			"The few people who rely on the in-place sort will need to use the return value; that goes in the release notes. A PR is welcome, it's a small change.",
		].join("\n"),
	],
	["tvoss", "Agreed, that's the plan."],
	["kiran-dv", "Thank you both! 🎉"],
	...crowd(noise(17)),
	["lvdberg", "#668 is this again, from the Vue side (a `readonly()` array)."],
	...crowd(noise(11)),
	["c0dex", "Unrelated, but #589 bit us this week too 😅"],
	...crowd(noise(8)),
	["dfrancois", "Will `maxSatisfying` change as well? It shouldn't modify my list either."],
	["ana-rk", "`maxSatisfying` and `minSatisfying` don't modify their input, they only loop over it. Only `sort`, `rsort` and `simplifyRange` do."],
	...crowd(noise(11)),
	["eli-w", "#666 is related, right? `sort()` blowing up on an invalid version in the list."],
	[
		"mhallqvist",
		"No, #666 is a separate request (skipping invalid versions instead of throwing). It needs its own discussion and isn't part of this. The plan for this issue is the one in my comment above.",
	],
	...crowd(noise(14)),
	["pk-ng", "Any ETA for 7.8.0?"],
	["tvoss", "Once someone sends the PR 🙂 See the plan above."],
	...crowd(late(10)),
	...crowd(noise(11)),
	...crowd(late(12)),
];

/** When the thread starts and when its last comment is posted. */
const FIRST_COMMENT = Date.parse("2026-11-10T09:41:00Z");
const LAST_COMMENT = Date.parse("2026-12-01T08:57:00Z");

/** The thread's comments, oldest first, with crowd authors and timestamps spread over three weeks. */
function comments(): CommentSpec[] {
	const gaps = ENTRIES.map(() => 0.2 + next());
	const total = gaps.reduce((sum, gap) => sum + gap, 0);
	let at = FIRST_COMMENT;
	let previous: string | undefined;
	return ENTRIES.map(([author, body], index) => {
		if (index > 0) at += ((LAST_COMMENT - FIRST_COMMENT) * gaps[index]!) / total;
		let who = author;
		while (who === undefined || (author === undefined && who === previous)) who = pick(USERS);
		previous = who;
		return [who, new Date(Math.round(at / 60_000) * 60_000).toISOString().replace(".000Z", "Z"), body];
	});
}

export const THREAD = {
	number: 657,
	title: "semver.sort() throws on frozen arrays (Redux Toolkit / Immer)",
	author: "kiran-dv",
	createdAt: "2026-11-10T08:14:00Z",
	body: [
		"We keep the list of published versions in a Redux Toolkit slice and sort it in a selector:",
		"",
		"```js",
		"const selectSortedVersions = createSelector([selectVersions], (versions) => semver.sort(versions))",
		"```",
		"",
		"In development this throws, because Immer freezes the state:",
		"",
		"```",
		"TypeError: Cannot assign to read only property '0' of object '[object Array]'",
		"    at Array.sort (<anonymous>)",
		"    at sort (node_modules/semver/functions/sort.js:4:37)",
		"    at selectSortedVersions (src/features/releases/selectors.ts:18:57)",
		"    at memoized (node_modules/reselect/dist/reselect.mjs:528:28)",
		"```",
		"",
		"In production nothing is frozen, so instead it quietly reorders the array in the store, which caused a confusing rendering bug before we found this.",
		"",
		"semver 7.7.3, Node 22.11, @reduxjs/toolkit 2.5.0.",
	].join("\n"),
	comments: comments(),
} as const;
