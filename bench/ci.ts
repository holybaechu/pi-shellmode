// The CI service's data: the runs, the test suite their test jobs ran, and the job logs. Test results are real:
// the suite runs semver's fixtures against the code each run tested, so a log's failures come from that code.
import { createHash } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SHARED_GRADER_DIR, SNAPSHOT_DIR, type Task, type TaskId } from "./tasks.ts";

export type Status = "success" | "failure" | "cancelled";

/** Which code a run's test jobs ran: the code before the task, or the code the model gets. */
export type Tree = "snapshot" | "checkout";

export interface CiJob {
	readonly name: string;
	readonly status: Status;
}

export interface LintError {
	readonly file: string;
	readonly line: number;
	readonly column: number;
	readonly message: string;
	readonly rule: string;
}

/** A run as the CI service stores it. `tree` and `lintErrors` never reach the model except through the logs. */
export interface CiRun {
	readonly id: number;
	readonly branch: string;
	readonly event: "push" | "pull_request";
	readonly sha: string;
	readonly message: string;
	readonly author: string;
	readonly startedAt: string;
	readonly status: Status;
	readonly jobs: readonly CiJob[];
	readonly tree: Tree;
	readonly lintErrors: readonly LintError[];
	readonly cancelled: boolean;
}

/** One fixture-driven assertion, already evaluated. */
export interface Check {
	readonly name: string;
	readonly ok: boolean;
	readonly found: unknown;
	readonly wanted: unknown;
	readonly compare: "===" | "deepEqual" | "throws";
}

export interface SuiteTest {
	readonly name: string;
	/** The source line of the assertion, for the failure report. */
	readonly line: number;
	readonly checks: readonly Check[];
}

export interface SuiteFile {
	readonly path: string;
	readonly tests: readonly SuiteTest[];
}

type RunSpec = Omit<CiRun, "status" | "jobs" | "sha" | "lintErrors" | "cancelled"> & {
	readonly lintErrors?: readonly LintError[];
	readonly cancelled?: boolean;
};

const NODE_VERSIONS = { "20.x": { node: "20.19.5", npm: "10.8.2" }, "22.x": { node: "22.21.1", npm: "10.9.4" } } as const;
const JOBS = ["lint", ...Object.keys(NODE_VERSIONS).map((version) => `test (${version})`)];

/** Recent runs, newest first. Every task starts from these. */
const BASE_RUNS: readonly RunSpec[] = [
	{
		id: 4823,
		branch: "fix/coerce-rtl-build",
		event: "pull_request",
		message: "fix: keep build metadata when coercing with rtl",
		author: "tvoss",
		startedAt: "2026-11-30T16:41:07Z",
		tree: "snapshot",
		lintErrors: [{ file: "functions/coerce.js", line: 42, column: 9, message: "'rtlBuild' is assigned a value but never used", rule: "no-unused-vars" }],
	},
	{
		id: 4821,
		branch: "main",
		event: "push",
		message: "docs: fix the hyphen range example in range.bnf (#744)",
		author: "mhallqvist",
		startedAt: "2026-11-30T14:05:52Z",
		tree: "snapshot",
	},
	{
		id: 4819,
		branch: "deps/tap-16.3.10",
		event: "pull_request",
		message: "deps: bump tap from 16.3.9 to 16.3.10",
		author: "dependabot[bot]",
		startedAt: "2026-11-29T09:12:30Z",
		tree: "snapshot",
		cancelled: true,
	},
	{
		id: 4818,
		branch: "deps/tap-16.3.10",
		event: "pull_request",
		message: "deps: bump tap from 16.3.9 to 16.3.10",
		author: "dependabot[bot]",
		startedAt: "2026-11-29T09:14:02Z",
		tree: "snapshot",
	},
	{
		id: 4815,
		branch: "main",
		event: "push",
		message: "chore: update copyright year in LICENSE (#741)",
		author: "tvoss",
		startedAt: "2026-11-28T11:30:18Z",
		tree: "snapshot",
	},
	{
		id: 4812,
		branch: "feat/intersects-cache",
		event: "pull_request",
		message: "perf: cache parsed comparators in intersects",
		author: "ana-rk",
		startedAt: "2026-11-27T15:48:44Z",
		tree: "snapshot",
	},
	{
		id: 4809,
		branch: "main",
		event: "push",
		message: "chore: release 7.7.3 (#738)",
		author: "github-actions[bot]",
		startedAt: "2026-11-26T10:02:11Z",
		tree: "snapshot",
	},
];

/** Runs a task adds on top of the base runs. */
const TASK_RUNS: Partial<Record<TaskId, readonly RunSpec[]>> = {
	"ci-red": [
		{
			id: 4826,
			branch: "main",
			event: "push",
			message: "refactor: simplify range desugaring (#745)",
			author: "mhallqvist",
			startedAt: "2026-12-01T08:12:39Z",
			tree: "checkout",
		},
	],
	// The merge of the fix for #676, which drops `''` and `||` along with the blank alternatives it was meant to drop.
	"empty-alternative": [
		{
			id: 4830,
			branch: "main",
			event: "push",
			message: "fix(range): ignore blank alternatives in a range (#752)",
			author: "ana-rk",
			startedAt: "2026-12-02T15:17:44Z",
			tree: "checkout",
		},
	],
	// What main took since 7.7.3: the fixes in the checkout, all green.
	"release-sweep": [
		{
			id: 4842,
			branch: "main",
			event: "push",
			message: "fix(inc): refuse to increment past Number.MAX_SAFE_INTEGER (#758)",
			author: "mhallqvist",
			startedAt: "2026-12-02T14:48:40Z",
			tree: "checkout",
		},
		{
			id: 4840,
			branch: "main",
			event: "push",
			message: "perf(sort): parse each version once (#756)",
			author: "gwen-t",
			startedAt: "2026-12-02T10:31:17Z",
			tree: "checkout",
		},
		{
			id: 4838,
			branch: "main",
			event: "push",
			message: "fix(range): reject a patch number after a wildcard minor (#755)",
			author: "ana-rk",
			startedAt: "2026-12-01T16:02:51Z",
			tree: "checkout",
		},
		{
			id: 4834,
			branch: "main",
			event: "push",
			message: "fix(inc): keep the prerelease number for dotted preids (#753)",
			author: "tvoss",
			startedAt: "2026-12-01T09:14:22Z",
			tree: "checkout",
		},
	],
};

/** The task's runs, newest first, with job statuses taken from the suite results of the code each run tested. */
export function ciRuns(task: Task, suites: Readonly<Record<Tree, readonly SuiteFile[]>>): CiRun[] {
	return [...(TASK_RUNS[task.id] ?? []), ...BASE_RUNS].map((spec) => {
		const lintErrors = spec.lintErrors ?? [];
		const cancelled = spec.cancelled ?? false;
		const testsPass = suites[spec.tree].every((file) => fileOk(file));
		const jobs = JOBS.map((name): CiJob => ({
			name,
			status: cancelled ? "cancelled" : (name === "lint" ? lintErrors.length === 0 : testsPass) ? "success" : "failure",
		}));
		const status: Status = cancelled ? "cancelled" : jobs.every((job) => job.status === "success") ? "success" : "failure";
		return { ...spec, sha: createHash("sha1").update(`run-${spec.id}`).digest("hex"), status, jobs, lintErrors, cancelled };
	});
}

const suiteCache = new Map<string, Promise<SuiteFile[]>>();

/**
 * The CI test suite's results on the snapshot with `overlayDir` copied over it. The code runs from a temp copy with
 * the fixtures at `test/fixtures`, where their `require('../../internal/constants.js')` resolves. Cached per overlay.
 */
export function suiteResults(overlayDir: string | undefined): Promise<SuiteFile[]> {
	const key = overlayDir ?? "";
	let results = suiteCache.get(key);
	if (!results) {
		results = (async () => {
			const root = await mkdtemp(tmpdir() + sep);
			try {
				await cp(SNAPSHOT_DIR, root, { recursive: true });
				if (overlayDir) await cp(overlayDir, root, { recursive: true });
				await cp(join(SHARED_GRADER_DIR, "fixtures"), join(root, "test", "fixtures"), { recursive: true });
				return runSuite(root);
			} finally {
				await rm(root, { recursive: true, force: true, maxRetries: 5 });
			}
		})();
		suiteCache.set(key, results);
	}
	return results;
}

/** A fixture row. The fixtures are untyped CommonJS data. */
type Row = readonly any[];

function runSuite(root: string): SuiteFile[] {
	const load = createRequire(join(root, "index.js"));
	const s = load("./index.js");
	const fixture = (name: string): Row[] => load(`./test/fixtures/${name}.cjs`);
	const comparisons = fixture("comparisons");
	const equality = fixture("equality");
	const increments = fixture("increments");
	const include = fixture("range-include");
	const exclude = fixture("range-exclude");
	const rangeParse = fixture("range-parse");
	const valid = fixture("valid-versions");
	const invalid = fixture("invalid-versions");
	const opts = (options: unknown) => (options && typeof options === "object" && Object.keys(options).length > 0 ? ` ${JSON.stringify(options)}` : "");

	/** A function of two versions over every comparisons row (v0 > v1) both ways, and every equality row. */
	const compareFile = (fn: string, wanted: { forward: boolean; backward: boolean; equal: boolean }): SuiteFile => ({
		path: `test/functions/${fn}.js`,
		tests: [
			{
				name: "comparison tests",
				line: 8,
				checks: comparisons.flatMap(([v0, v1, loose]) => [
					check(`${fn}('${v0}', '${v1}')`, () => s[fn](v0, v1, loose), wanted.forward),
					check(`${fn}('${v1}', '${v0}')`, () => s[fn](v1, v0, loose), wanted.backward),
				]),
			},
			{
				name: "equality tests",
				line: 17,
				checks: equality.map(([v0, v1, loose]) => check(`${fn}('${v0}', '${v1}')`, () => s[fn](v0, v1, loose), wanted.equal)),
			},
		],
	});

	return [
		{
			path: "test/classes/range.js",
			tests: [
				{
					name: "range tests",
					line: 15,
					checks: include.map(([range, version, options = {}]) =>
						check(`${range} satisfied by ${version}${opts(options)}`, () => new s.Range(range, options).test(version), true),
					),
				},
				{
					name: "negative range tests",
					line: 26,
					checks: exclude.map(([range, version, options = {}]) =>
						check(`${range} not satisfied by ${version}${opts(options)}`, () => new s.Range(range, options).test(version), false),
					),
				},
				{
					name: "tostrings",
					line: 33,
					checks: rangeParse
						.filter(([, expected]) => expected !== null)
						.map(([range, expected, options]) => check(`${range} => ${expected}${opts(options)}`, () => new s.Range(range, options).toString() || "*", expected)),
				},
				{
					name: "range parsing",
					line: 39,
					checks: rangeParse.map(([range, expected, options]) =>
						expected === null
							? throwsCheck(`invalid range: ${range}${opts(options)}`, () => new s.Range(range, options))
							: check(`${range} => ${expected}${opts(options)}`, () => new s.Range(range, options).range || "*", expected),
					),
				},
			],
		},
		{
			path: "test/classes/semver.js",
			tests: [
				{
					name: "valid versions",
					line: 12,
					checks: valid.map(([version, major, minor, patch, prerelease, build]) => {
						const wanted = { major, minor, patch, prerelease, build, raw: version };
						return check(version, () => {
							const parsed = new s.SemVer(version);
							return { major: parsed.major, minor: parsed.minor, patch: parsed.patch, prerelease: parsed.prerelease, build: parsed.build, raw: parsed.raw };
						}, wanted, "deepEqual");
					}),
				},
				{
					name: "invalid versions",
					line: 30,
					checks: invalid.map(([version, message, options]) => throwsCheck(String(message), () => new s.SemVer(version, options))),
				},
				{
					name: "comparisons",
					line: 41,
					checks: comparisons.flatMap(([v0, v1, loose]) => [
						check(`compare(${v0}, ${v1})`, () => new s.SemVer(v0, loose).compare(v1), 1),
						check(`compare(${v1}, ${v0})`, () => new s.SemVer(v1, loose).compare(v0), -1),
					]),
				},
				{
					name: "equality",
					line: 55,
					checks: equality.map(([v0, v1, loose]) => check(`compare(${v0}, ${v1})`, () => new s.SemVer(v0, loose).compare(v1), 0)),
				},
				{
					name: "incrementing",
					line: 66,
					checks: increments.map(([version, release, wanted, options, id, base]) =>
						check(`inc(${version}, ${release}, ${id}, ${base})`, () => {
							const parsed = s.parse(version, options);
							try {
								return parsed === null ? null : parsed.inc(release, id, base).version;
							} catch {
								return null;
							}
						}, wanted),
					),
				},
			],
		},
		{
			path: "test/functions/compare.js",
			tests: [
				{
					name: "comparison tests",
					line: 8,
					checks: comparisons.flatMap(([v0, v1, loose]) => [
						check(`compare('${v0}', '${v1}')`, () => s.compare(v0, v1, loose), 1),
						check(`compare('${v1}', '${v0}')`, () => s.compare(v1, v0, loose), -1),
						check(`compare('${v0}', '${v0}')`, () => s.compare(v0, v0, loose), 0),
						check(`compare('${v1}', '${v1}')`, () => s.compare(v1, v1, loose), 0),
					]),
				},
				{
					name: "equality tests",
					line: 22,
					checks: equality.flatMap(([v0, v1, loose]) => [
						check(`compare(${v0}, ${v1})`, () => s.compare(v0, v1, loose), 0),
						check(`compare(${v1}, ${v0})`, () => s.compare(v1, v0, loose), 0),
					]),
				},
			],
		},
		{
			path: "test/functions/cmp.js",
			tests: [
				{
					name: "comparison tests",
					line: 10,
					checks: comparisons.flatMap(([v0, v1, loose]) =>
						([[">", true], ["<", false], [">=", true], ["<=", false], ["!=", true], ["==", false]] as const).map(([op, wanted]) =>
							check(`cmp('${v0}' ${op} '${v1}')`, () => s.cmp(v0, op, v1, loose), wanted),
						),
					),
				},
				{
					name: "equality tests",
					line: 21,
					checks: equality.flatMap(([v0, v1, loose]) =>
						([["==", true], ["!=", false], [">=", true], ["<=", true]] as const).map(([op, wanted]) =>
							check(`cmp('${v0}' ${op} '${v1}')`, () => s.cmp(v0, op, v1, loose), wanted),
						),
					),
				},
			],
		},
		{
			path: "test/functions/compare-loose.js",
			tests: [
				{
					name: "strict vs loose version numbers",
					line: 9,
					checks: comparisons.flatMap(([v0, v1]) => [
						check(`compareLoose('${v0}', '${v1}')`, () => s.compareLoose(v0, v1), 1),
						check(`compareLoose('${v1}', '${v0}')`, () => s.compareLoose(v1, v0), -1),
					]),
				},
			],
		},
		compareFile("eq", { forward: false, backward: false, equal: true }),
		compareFile("gt", { forward: true, backward: false, equal: false }),
		compareFile("gte", { forward: true, backward: false, equal: true }),
		compareFile("lt", { forward: false, backward: true, equal: false }),
		compareFile("lte", { forward: false, backward: true, equal: true }),
		compareFile("neq", { forward: true, backward: true, equal: false }),
		{
			path: "test/functions/inc.js",
			tests: [
				{
					name: "increment versions test",
					line: 9,
					checks: increments.map(([version, release, wanted, options, id, base]) =>
						check(`inc(${version}, ${release}, ${id}, ${base})`, () => s.inc(version, release, options, id, base), wanted),
					),
				},
			],
		},
		{
			path: "test/functions/parse.js",
			tests: [
				{
					name: "returns null instead of throwing when presented with garbage",
					line: 8,
					checks: invalid.map(([version, message, options]) => check(String(message), () => s.parse(version, options), null)),
				},
				{
					name: "parse a version into a SemVer object",
					line: 15,
					checks: valid.map(([version]) => check(`parse(${version})`, () => s.parse(version)?.version, s.clean(version))),
				},
			],
		},
		{
			path: "test/functions/rcompare.js",
			tests: [
				{
					name: "rcompare",
					line: 8,
					checks: [
						...comparisons.flatMap(([v0, v1, loose]) => [
							check(`rcompare('${v0}', '${v1}')`, () => s.rcompare(v0, v1, loose), -1),
							check(`rcompare('${v1}', '${v0}')`, () => s.rcompare(v1, v0, loose), 1),
						]),
						...equality.map(([v0, v1, loose]) => check(`rcompare('${v0}', '${v1}')`, () => s.rcompare(v0, v1, loose), 0)),
					],
				},
			],
		},
		{
			path: "test/functions/satisfies.js",
			tests: [
				{
					name: "range tests",
					line: 8,
					checks: include.map(([range, version, options = {}]) =>
						check(`${range} satisfied by ${version}${opts(options)}`, () => s.satisfies(version, range, options), true),
					),
				},
				{
					name: "negative range tests",
					line: 16,
					checks: exclude.map(([range, version, options = {}]) =>
						check(`${range} not satisfied by ${version}${opts(options)}`, () => s.satisfies(version, range, options), false),
					),
				},
			],
		},
		{
			path: "test/functions/valid.js",
			tests: [
				{
					name: "validate a version into a SemVer object",
					line: 9,
					checks: [
						...valid.map(([version]) => check(`valid(${version})`, () => s.valid(version) !== null, true)),
						...invalid.map(([version, message, options]) => check(String(message), () => s.valid(version, options), null)),
					],
				},
			],
		},
		{
			path: "test/ranges/valid.js",
			tests: [
				{
					name: "valid range test",
					line: 8,
					checks: rangeParse.map(([range, expected, options]) =>
						check(`validRange(${JSON.stringify(range)})${opts(options)}`, () => s.validRange(range, options), expected),
					),
				},
			],
		},
	];
}

function check(name: string, run: () => unknown, wanted: unknown, compare: "===" | "deepEqual" = "==="): Check {
	let found: unknown;
	try {
		found = run();
	} catch (error) {
		found = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
	}
	const ok = compare === "===" ? Object.is(found, wanted) : isDeepStrictEqual(found, wanted);
	return { name, ok, found, wanted, compare };
}

function throwsCheck(name: string, run: () => unknown): Check {
	try {
		run();
		return { name, ok: false, found: "no error", wanted: "TypeError", compare: "throws" };
	} catch (error) {
		const found = error instanceof Error ? error.name : String(error);
		return { name, ok: found === "TypeError", found, wanted: "TypeError", compare: "throws" };
	}
}

function fileOk(file: SuiteFile): boolean {
	return file.tests.every((test) => test.checks.every((c) => c.ok));
}

// ---------------------------------------------------------------------------------------------------------------
// Logs, as the CI prints them: one timestamped line per output line, a group per step.

/** A run's job log, rendered on request from the run and the results of the code it tested. */
export function jobLog(run: CiRun, job: string, suites: Readonly<Record<Tree, readonly SuiteFile[]>>): string[] {
	const index = JOBS.indexOf(job);
	const clock = new Clock(Date.parse(run.startedAt) + index * 2_300, run.id * 31 + index);
	const out: string[] = [];
	const emit = (text = "", stepMs = 1) => {
		out.push(`${clock.tick(stepMs)} ${text}`);
	};
	const version = job === "lint" ? "22.x" : (job.slice("test (".length, -1) as keyof typeof NODE_VERSIONS);
	const runtime = NODE_VERSIONS[version];

	setUp(emit, run, job, version, runtime.node, runtime.npm);
	if (run.cancelled) {
		emit("##[error]The operation was canceled.", 41_000);
		cleanUp(emit);
		return out;
	}
	emit(`##[group]Run npx eslint "**/*.{js,cjs,ts,mjs,jsx,tsx}"`, 900);
	emit(`npx eslint "**/*.{js,cjs,ts,mjs,jsx,tsx}"`, 2);
	emit("shell: /usr/bin/bash -e {0}", 1);
	emit("##[endgroup]", 1);
	if (job === "lint") {
		if (run.lintErrors.length > 0) {
			emit("", 5_800);
			for (const file of new Set(run.lintErrors.map((error) => error.file))) {
				emit(`/home/runner/work/node-semver/node-semver/${file}`, 1);
				for (const error of run.lintErrors.filter((candidate) => candidate.file === file)) {
					emit(`  ${error.line}:${error.column}  error  ${error.message}  ${error.rule}`, 1);
				}
			}
			emit("", 1);
			const count = run.lintErrors.length;
			emit(`✖ ${count} problem${count === 1 ? "" : "s"} (${count} error${count === 1 ? "" : "s"}, 0 warnings)`, 1);
			emit("", 1);
			emit("##[error]Process completed with exit code 1.", 40);
		}
		cleanUp(emit);
		return out;
	}
	emit(`##[group]Run npx tap --reporter=tap --no-coverage --timeout=30`, 6_100);
	emit(`npx tap --reporter=tap --no-coverage --timeout=30`, 2);
	emit("shell: /usr/bin/bash -e {0}", 1);
	emit("##[endgroup]", 1);
	const failed = tapOutput(emit, suites[run.tree], runtime.node);
	if (failed > 0) emit("##[error]Process completed with exit code 1.", 60);
	cleanUp(emit);
	return out;
}

function setUp(emit: (text?: string, stepMs?: number) => void, run: CiRun, job: string, version: string, node: string, npm: string): void {
	const lines = [
		"Current runner version: '2.329.0'",
		"##[group]Runner Image Provisioner",
		"Hosted Compute Agent",
		"Version: 20251016.436",
		"Commit: 8ab8ac8bfd662a3739dab9fe09456aba92132568",
		"Build Date: 2025-10-15T20:44:12Z",
		"##[endgroup]",
		"##[group]Operating System",
		"Ubuntu",
		"24.04.3",
		"LTS",
		"##[endgroup]",
		"##[group]Runner Image",
		"Image: ubuntu-24.04",
		"Version: 20251112.124.1",
		"Included Software: https://github.com/actions/runner-images/blob/ubuntu24/20251112.124/images/ubuntu/Ubuntu2404-Readme.md",
		"Image Release: https://github.com/actions/runner-images/releases/tag/ubuntu24%2F20251112.124",
		"##[endgroup]",
		"##[group]GITHUB_TOKEN Permissions",
		"Contents: read",
		"Metadata: read",
		"##[endgroup]",
		"Secret source: Actions",
		"Prepare workflow directory",
		"Prepare all required actions",
		"Getting action download info",
		"Download action repository 'actions/checkout@v4' (SHA:08eba0b27e820071cde6df949e0beb9ba4906955)",
		"Download action repository 'actions/setup-node@v4' (SHA:49933ea5288caeca8642d1e84afbd3f7d6820020)",
		`Complete job name: ${job}`,
		"##[group]Run actions/checkout@v4",
		"with:",
		"  repository: npm/node-semver",
		"  token: ***",
		"  ssh-strict: true",
		"  ssh-user: git",
		"  persist-credentials: true",
		"  clean: true",
		"  sparse-checkout-cone-mode: true",
		"  fetch-depth: 1",
		"  fetch-tags: false",
		"  show-progress: true",
		"  lfs: false",
		"  submodules: false",
		"  set-safe-directory: true",
		"##[endgroup]",
		"Syncing repository: npm/node-semver",
		"##[group]Getting Git version info",
		"Working directory is '/home/runner/work/node-semver/node-semver'",
		"[command]/usr/bin/git version",
		"git version 2.51.2",
		"##[endgroup]",
		"Temporarily overriding HOME='/home/runner/work/_temp/0b6e1c52-6f0e-4c1a-9a43-1f1ad2d5b9f3' before making global git config changes",
		"Adding repository directory to the temporary git global config as a safe directory",
		"[command]/usr/bin/git config --global --add safe.directory /home/runner/work/node-semver/node-semver",
		"Deleting the contents of '/home/runner/work/node-semver/node-semver'",
		"##[group]Initializing the repository",
		"[command]/usr/bin/git init /home/runner/work/node-semver/node-semver",
		"Initialized empty Git repository in /home/runner/work/node-semver/node-semver/.git/",
		"[command]/usr/bin/git remote add origin https://github.com/npm/node-semver",
		"##[endgroup]",
		"##[group]Disabling automatic garbage collection",
		"[command]/usr/bin/git config --local gc.auto 0",
		"##[endgroup]",
		"##[group]Fetching the repository",
		`[command]/usr/bin/git -c protocol.version=2 fetch --no-tags --prune --no-recurse-submodules --depth=1 origin +${run.sha}:refs/remotes/origin/${run.branch}`,
		`From https://github.com/npm/node-semver`,
		` * [new ref]         ${run.sha} -> origin/${run.branch}`,
		"##[endgroup]",
		"##[group]Determining the checkout info",
		"##[endgroup]",
		`[command]/usr/bin/git checkout --progress --force -B ${run.branch} refs/remotes/origin/${run.branch}`,
		`Switched to a new branch '${run.branch}'`,
		`branch '${run.branch}' set up to track 'origin/${run.branch}'.`,
		"[command]/usr/bin/git log -1 --format=%H",
		run.sha,
		"##[group]Run actions/setup-node@v4",
		"with:",
		`  node-version: ${version}`,
		"  check-latest: false",
		"  token: ***",
		"##[endgroup]",
		`Attempting to download ${version}...`,
		`Acquiring ${node} - x64 from https://github.com/actions/node-versions/releases/download/${node}-17926373493/node-${node}-linux-x64.tar.gz`,
		"Extracting ...",
		"[command]/usr/bin/tar xz --strip 1 --warning=no-unknown-keyword --overwrite -C /home/runner/work/_temp/2c41f2e8-97a3-4f6d-8a8e-34b0a9de5c11 -f /home/runner/work/_temp/4a9e3c0d-5b18-4f02-9d3e-0a2e6ef8b1d7",
		"Adding to the cache ...",
		"##[group]Environment details",
		`node: v${node}`,
		`npm: ${npm}`,
		"yarn: 1.22.22",
		"##[endgroup]",
		"##[group]Run npm install --no-save --no-audit --no-fund tap@16.3.10 eslint@8.57.1 @npmcli/eslint-config@5.1.0",
		"npm install --no-save --no-audit --no-fund tap@16.3.10 eslint@8.57.1 @npmcli/eslint-config@5.1.0",
		"shell: /usr/bin/bash -e {0}",
		"##[endgroup]",
		"npm warn deprecated inflight@1.0.6: This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value, which is much more comprehensive and powerful.",
		"npm warn deprecated rimraf@3.0.2: Rimraf versions prior to v4 are no longer supported",
		"npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported",
		"npm warn deprecated @humanwhocodes/config-array@0.13.0: Use @eslint/config-array instead",
		"npm warn deprecated @humanwhocodes/object-schema@2.0.3: Use @eslint/object-schema instead",
		"npm warn deprecated eslint@8.57.1: This version is no longer supported. Please see https://eslint.org/version-support for other options.",
		"",
		"added 412 packages in 9s",
	];
	for (const line of lines) emit(line, line.startsWith("[command]") ? 180 : line.startsWith("added") ? 8_700 : 3);
}

function cleanUp(emit: (text?: string, stepMs?: number) => void): void {
	for (const line of [
		"Post job cleanup.",
		"[command]/usr/bin/git version",
		"git version 2.51.2",
		"Temporarily overriding HOME='/home/runner/work/_temp/6f1b2e0a-3c4d-4b5e-8f7a-9d0c1e2f3a4b' before making global git config changes",
		"Adding repository directory to the temporary git global config as a safe directory",
		"[command]/usr/bin/git config --global --add safe.directory /home/runner/work/node-semver/node-semver",
		"[command]/usr/bin/git config --local --name-only --get-regexp core\\.sshCommand",
		"[command]/usr/bin/git submodule foreach --recursive sh -c \"git config --local --name-only --get-regexp 'core\\.sshCommand' && git config --local --unset-all 'core.sshCommand' || :\"",
		"[command]/usr/bin/git config --local --name-only --get-regexp http\\.https\\:\\/\\/github\\.com\\/\\.extraheader",
		"http.https://github.com/.extraheader",
		"[command]/usr/bin/git config --local --unset-all http.https://github.com/.extraheader",
		"Cleaning up orphan processes",
	]) {
		emit(line, 40);
	}
}

/** Node-tap's TAP output for the suite: a subtest per file, one per test, a line per assertion. Returns failed files. */
function tapOutput(emit: (text?: string, stepMs?: number) => void, files: readonly SuiteFile[], node: string): number {
	emit("TAP version 13", 400);
	let failedFiles = 0;
	files.forEach((file, fileIndex) => {
		emit(`# Subtest: ${file.path}`, 250);
		let failedTests = 0;
		let fileMs = 0;
		file.tests.forEach((test, testIndex) => {
			emit(`    # Subtest: ${test.name}`, 2);
			let failedChecks = 0;
			let testMs = 0;
			test.checks.forEach((c, checkIndex) => {
				const ms = 1 + (checkIndex % 3);
				testMs += ms;
				if (c.ok) {
					emit(`        ok ${checkIndex + 1} - ${c.name}`, ms);
					return;
				}
				failedChecks++;
				emit(`        not ok ${checkIndex + 1} - ${c.name}`, ms);
				for (const line of failureDetails(c, file.path, test.line)) emit(`          ${line}`, 0);
				emit("", 0);
			});
			emit(`        1..${test.checks.length}`, 1);
			if (failedChecks > 0) emit(`        # failed ${failedChecks} of ${test.checks.length} tests`, 0);
			if (failedChecks > 0) failedTests++;
			fileMs += testMs + 3;
			emit(`    ${failedChecks > 0 ? "not ok" : "ok"} ${testIndex + 1} - ${test.name} # time=${(testMs * 1.137).toFixed(3)}ms`, 1);
			emit("", 0);
		});
		emit(`    1..${file.tests.length}`, 1);
		if (failedTests > 0) emit(`    # failed ${failedTests} of ${file.tests.length} tests`, 0);
		emit(`    # time=${(fileMs * 1.21).toFixed(3)}ms`, 0);
		if (failedTests === 0) {
			emit(`ok ${fileIndex + 1} - ${file.path} # time=${(fileMs * 1.21 + 310).toFixed(3)}ms`, 320);
		} else {
			failedFiles++;
			emit(`not ok ${fileIndex + 1} - ${file.path} # time=${(fileMs * 1.21 + 310).toFixed(3)}ms`, 320);
			for (const line of [
				"---",
				"env: {}",
				`file: ${file.path}`,
				"timeout: 30000",
				`command: /opt/hostedtoolcache/node/${node}/x64/bin/node`,
				"args:",
				`  - ${file.path}`,
				"stdio:",
				"  - 0",
				"  - pipe",
				"  - 2",
				"cwd: /home/runner/work/node-semver/node-semver",
				"exitCode: 1",
				"...",
			]) {
				emit(`  ${line}`, 0);
			}
		}
		emit("", 0);
	});
	emit(`1..${files.length}`, 5);
	if (failedFiles > 0) emit(`# failed ${failedFiles} of ${files.length} tests`, 0);
	emit(`# time=${(files.length * 0.83).toFixed(3)}s`, 0);
	return failedFiles;
}

/** Node-tap's YAML block for a failed assertion. */
function failureDetails(c: Check, path: string, line: number): string[] {
	const at = ["at:", `  line: ${line}`, "  column: 7", `  file: ${path}`, "  type: Test"];
	const stack = ["stack: |", `  ${path}:${line}:7`, "  Array.forEach (<anonymous>)", `  Test.<anonymous> (${path}:${line - 2}:16)`];
	const values =
		c.compare === "throws"
			? [`found: ${yaml(c.found)}`, `wanted: ${yaml(c.wanted)}`]
			: [`found: ${yaml(c.found)}`, `wanted: ${yaml(c.wanted)}`, `compare: ${c.compare}`];
	return ["---", ...values, ...at, ...stack, "..."];
}

function yaml(value: unknown): string {
	if (typeof value === "string") return /^[\w.<>=^~ |*+-]+$/.test(value) && !/^\d/.test(value) ? value : JSON.stringify(value);
	return JSON.stringify(value) ?? String(value);
}

/** Timestamps that only move forward, with a little seeded jitter, in the CI's format. */
class Clock {
	#ms: number;
	#seed: number;
	constructor(startMs: number, seed: number) {
		this.#ms = startMs;
		this.#seed = seed;
	}
	tick(stepMs: number): string {
		this.#seed = (this.#seed * 1_103_515_245 + 12_345) % 2_147_483_648;
		const jitter = this.#seed / 2_147_483_648;
		this.#ms += stepMs * (0.6 + jitter * 0.8);
		const whole = Math.floor(this.#ms);
		const fraction = String(Math.floor((this.#ms - whole) * 10_000)).padStart(4, "0");
		return `${new Date(whole).toISOString().slice(0, 23)}${fraction}Z`;
	}
}
