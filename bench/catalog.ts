// The tool catalog: the integrations a JS library team's agent carries besides CI and the issue tracker. `core` is
// the five service tools alone. `full` adds code review, team chat, error tracking, a docs wiki, the package
// registry, on-call, and a few more read-only CI and tracker tools. Their data is fixed and small. None of them reads
// or changes the CI runs, the job logs or the tracker's issues, and their writes report success and change nothing.
import { createHash } from "node:crypto";
import type { JsonValue } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ToolNamespace } from "@earendil-works/pi-coding-agent";
import { type Static, type TObject, Type } from "typebox";
import type { ServiceExposure } from "./arms.ts";
import { LABELS } from "./issues.ts";

export const CATALOGS = ["core", "full"] as const;
export type Catalog = (typeof CATALOGS)[number];

export function parseCatalog(value: string): Catalog {
	const catalog = CATALOGS.find((candidate) => candidate === value);
	if (!catalog) throw new Error(`unknown catalog "${value}". Catalogs: ${CATALOGS.join(", ")}`);
	return catalog;
}

/** Every integration's namespace. The service tools use `ci` and `issues` too, so codemode groups them together. */
export const NAMESPACES = {
	ci: { name: "ci", description: "CI for this repository (GitHub Actions)" },
	issues: { name: "issues", description: "This repository's issue tracker" },
	pulls: { name: "pulls", description: "Pull requests and code review for this repository" },
	chat: { name: "chat", description: "The team's chat workspace" },
	errors: { name: "errors", description: "Error tracking for the range calculator website" },
	wiki: { name: "wiki", description: "The team's wiki" },
	registry: { name: "registry", description: "The npm registry" },
	oncall: { name: "oncall", description: "On-call schedules and incidents" },
} satisfies Record<string, ToolNamespace>;

/** `{ type: "string", enum }`, which every provider accepts, typed as the union of the values. */
export function stringEnum<const T extends string>(values: readonly T[], description: string) {
	return Type.Unsafe<T>({ type: "string", enum: values, description });
}

interface CatalogTool {
	readonly name: string;
	readonly label: string;
	readonly description: string;
	readonly namespace: ToolNamespace;
	/** False for a write, which reports success and changes nothing. */
	readonly readOnly: boolean;
	readonly parameters: TObject;
	readonly outputSchema: TObject;
	/** The structured result, which the model also gets as JSON text. Throws when an argument names nothing. */
	run(params: unknown): JsonValue;
}

/** Ties a tool's `run` to its schemas, so its arguments and result are typed by them. */
function tool<P extends TObject, O extends TObject>(spec: Omit<CatalogTool, "parameters" | "outputSchema" | "run"> & {
	readonly parameters: P;
	readonly outputSchema: O;
	run(params: Static<P>): Static<O>;
}): CatalogTool {
	return { ...spec, run: (params) => spec.run(params as Static<P>) as JsonValue };
}

/** When the catalog's writes happen: its data stops on the morning of 2026-12-01. */
const NOW = "2026-12-01T10:30:00Z";

/** A stable id for a write's arguments, so the same call always gets the same id. */
function stableId(params: unknown): number {
	return Number.parseInt(createHash("sha1").update(JSON.stringify(params)).digest("hex").slice(0, 7), 16);
}

/** Whether every word of `query` appears in one of the texts, ignoring case. */
function matches(query: string | undefined, ...texts: string[]): boolean {
	const haystack = texts.join("\n").toLowerCase();
	return (query ?? "").toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

function find<T>(items: readonly T[], found: (item: T) => boolean, missing: string): T {
	const item = items.find(found);
	if (item === undefined) throw new Error(missing);
	return item;
}

const limit = (fallback: number, maximum = 100) =>
	Type.Optional(Type.Integer({ minimum: 1, maximum, description: `Most results to return (default ${fallback})` }));

// --- CI and tracker, read-only extras -----------------------------------------------------------------------------

const WORKFLOWS = [
	{ id: 1101, name: "CI", path: ".github/workflows/ci.yml", state: "active", triggers: ["push", "pull_request", "workflow_dispatch"] },
	{ id: 1102, name: "CodeQL", path: ".github/workflows/codeql-analysis.yml", state: "active", triggers: ["push", "pull_request", "schedule"] },
	{ id: 1103, name: "Release", path: ".github/workflows/release.yml", state: "active", triggers: ["push", "workflow_dispatch"] },
	{ id: 1104, name: "Audit", path: ".github/workflows/audit.yml", state: "active", triggers: ["schedule", "workflow_dispatch"] },
	{ id: 1105, name: "Post Dependabot", path: ".github/workflows/post-dependabot.yml", state: "disabled", triggers: ["pull_request"] },
];

const CACHES = [
	{ id: 88214, key: "node-cache-Linux-x64-npm-5f0c9d2e7a", ref: "refs/heads/main", size_in_bytes: 41_873_920, last_accessed_at: "2026-11-30T14:06:31Z" },
	{ id: 88197, key: "node-cache-Linux-x64-npm-5f0c9d2e7a", ref: "refs/pull/743/merge", size_in_bytes: 41_873_920, last_accessed_at: "2026-11-29T09:14:40Z" },
	{ id: 88102, key: "node-cache-Linux-x64-npm-2b81e4a90c", ref: "refs/heads/main", size_in_bytes: 41_602_048, last_accessed_at: "2026-11-26T10:02:52Z" },
];

const LABEL_INFO: Readonly<Record<string, readonly [color: string, description: string]>> = {
	bug: ["d73a4a", "Something isn't working"],
	cli: ["1d76db", "The semver command line tool"],
	confirmed: ["0e8a16", "Reproduced by a maintainer"],
	documentation: ["0075ca", "Improvements or additions to documentation"],
	duplicate: ["cfd3d7", "This issue or pull request already exists"],
	enhancement: ["a2eeef", "New feature or request"],
	"good first issue": ["7057ff", "Good for newcomers"],
	"help wanted": ["008672", "Extra attention is needed"],
	"needs-triage": ["fbca04", "Not looked at by a maintainer yet"],
	question: ["d876e3", "Further information is requested"],
	wontfix: ["ffffff", "This will not be worked on"],
};

const MILESTONES = [
	{ number: 6, title: "7.7.4", state: "open", due_on: "2026-12-15", description: "Patch release" },
	{ number: 7, title: "8.0.0", state: "open", due_on: null, description: "Drop support for Node 18 and older" },
	{ number: 5, title: "7.7.3", state: "closed", due_on: "2026-11-26", description: "Patch release" },
	{ number: 4, title: "7.7.0", state: "closed", due_on: "2025-11-01", description: "The release increment type" },
];

const ciTools = [
	tool({
		name: "ci_list_workflows",
		label: "CI workflows",
		description: "List this repository's CI workflows: name, file, triggers, and whether the workflow is active.",
		namespace: NAMESPACES.ci,
		readOnly: true,
		parameters: Type.Object({ state: Type.Optional(stringEnum(["active", "disabled", "all"], "Default all")) }),
		outputSchema: Type.Object({
			workflows: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String(), path: Type.String(), state: Type.String(), triggers: Type.Array(Type.String()) })),
		}),
		run: ({ state = "all" }) => ({ workflows: WORKFLOWS.filter((workflow) => state === "all" || workflow.state === state) }),
	}),
	tool({
		name: "ci_list_artifacts",
		label: "CI artifacts",
		description: "List the artifacts that CI runs uploaded, newest first, optionally for one run or by name.",
		namespace: NAMESPACES.ci,
		readOnly: true,
		parameters: Type.Object({
			run_id: Type.Optional(Type.Integer({ description: "Only artifacts of this run" })),
			name: Type.Optional(Type.String({ description: "Only artifacts with this name" })),
			limit: limit(30),
		}),
		outputSchema: Type.Object({
			total_count: Type.Integer(),
			artifacts: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String(), size_in_bytes: Type.Integer(), run_id: Type.Integer(), expired: Type.Boolean() })),
		}),
		// The CI workflow uploads no artifacts.
		run: () => ({ total_count: 0, artifacts: [] }),
	}),
	tool({
		name: "ci_list_caches",
		label: "CI caches",
		description: "List the dependency caches CI keeps for this repository, most recently used first.",
		namespace: NAMESPACES.ci,
		readOnly: true,
		parameters: Type.Object({
			key: Type.Optional(Type.String({ description: "Only caches whose key starts with this" })),
			ref: Type.Optional(Type.String({ description: 'Only caches for this git ref, for example "refs/heads/main"' })),
		}),
		outputSchema: Type.Object({
			total_count: Type.Integer(),
			caches: Type.Array(Type.Object({ id: Type.Integer(), key: Type.String(), ref: Type.String(), size_in_bytes: Type.Integer(), last_accessed_at: Type.String() })),
		}),
		run: ({ key, ref }) => {
			const caches = CACHES.filter((cache) => (key === undefined || cache.key.startsWith(key)) && (ref === undefined || cache.ref === ref));
			return { total_count: caches.length, caches };
		},
	}),
	tool({
		name: "issues_list_labels",
		label: "Issue labels",
		description: "List the labels defined in this repository's issue tracker, with their descriptions.",
		namespace: NAMESPACES.issues,
		readOnly: true,
		parameters: Type.Object({}),
		outputSchema: Type.Object({ labels: Type.Array(Type.Object({ name: Type.String(), color: Type.String(), description: Type.String() })) }),
		run: () => ({ labels: LABELS.map((name) => ({ name, color: LABEL_INFO[name]?.[0] ?? "ededed", description: LABEL_INFO[name]?.[1] ?? "" })) }),
	}),
	tool({
		name: "issues_list_milestones",
		label: "Milestones",
		description: "List the issue tracker's milestones with their due dates.",
		namespace: NAMESPACES.issues,
		readOnly: true,
		parameters: Type.Object({ state: Type.Optional(stringEnum(["open", "closed", "all"], "Default open")) }),
		outputSchema: Type.Object({
			milestones: Type.Array(
				Type.Object({ number: Type.Integer(), title: Type.String(), state: Type.String(), due_on: Type.Union([Type.String(), Type.Null()]), description: Type.String() }),
			),
		}),
		run: ({ state = "open" }) => ({ milestones: MILESTONES.filter((milestone) => state === "all" || milestone.state === state) }),
	}),
];

// --- Pull requests ------------------------------------------------------------------------------------------------

const COLLABORATORS = ["mhallqvist", "tvoss", "ana-rk"];

/** The open pull requests, newest first. Their branches match the CI's pull request runs. */
const PULLS = [
	{
		number: 746,
		title: "fix: keep build metadata when coercing with rtl",
		author: "tvoss",
		head: "fix/coerce-rtl-build",
		created_at: "2026-11-30T16:38:12Z",
		draft: true,
		labels: [] as string[],
		requested_reviewers: ["mhallqvist"],
		body: "With `rtl: true`, `coerce()` drops the `+build` part that the left-to-right path keeps. This keeps it in both.\n\nStill a draft: lint complains about a variable I meant to remove.",
		files: [
			{ filename: "functions/coerce.js", status: "modified", additions: 9, deletions: 3 },
			{ filename: "test/functions/coerce.js", status: "modified", additions: 14, deletions: 0 },
		],
		reviews: [] as { id: number; author: string; state: string; submitted_at: string; body: string }[],
	},
	{
		number: 743,
		title: "deps: bump tap from 16.3.9 to 16.3.10",
		author: "dependabot[bot]",
		head: "deps/tap-16.3.10",
		created_at: "2026-11-29T09:11:47Z",
		draft: false,
		labels: ["dependencies"],
		requested_reviewers: [],
		body: "Bumps [tap](https://github.com/tapjs/tapjs) from 16.3.9 to 16.3.10.",
		files: [{ filename: "package.json", status: "modified", additions: 1, deletions: 1 }],
		reviews: [{ id: 2318840117, author: "tvoss", state: "APPROVED", submitted_at: "2026-11-29T10:02:15Z", body: "" }],
	},
	{
		number: 740,
		title: "perf: cache parsed comparators in intersects",
		author: "ana-rk",
		head: "feat/intersects-cache",
		created_at: "2026-11-27T15:46:03Z",
		draft: false,
		labels: ["enhancement"],
		requested_reviewers: ["tvoss"],
		body: "`intersects()` parsed every comparator again for each pair. This parses each one once per call, which makes large ranges about 30% faster.",
		files: [
			{ filename: "ranges/intersects.js", status: "modified", additions: 12, deletions: 4 },
			{ filename: "internal/lrucache.js", status: "modified", additions: 3, deletions: 1 },
		],
		reviews: [
			{
				id: 2317702934,
				author: "mhallqvist",
				state: "CHANGES_REQUESTED",
				submitted_at: "2026-11-28T09:30:44Z",
				body: "The cache key needs the options too, or loose and strict parses share entries.",
			},
		],
	},
];

const PullSummary = Type.Object({
	number: Type.Integer(),
	title: Type.String(),
	state: Type.String(),
	draft: Type.Boolean(),
	author: Type.String(),
	head: Type.String(),
	base: Type.String(),
	created_at: Type.String(),
	requested_reviewers: Type.Array(Type.String()),
});
const PullNumber = Type.Integer({ description: "Pull request number" });

function pull(number: number) {
	return find(PULLS, (candidate) => candidate.number === number, `pull request #${number} not found`);
}

function pullSummary(pr: (typeof PULLS)[number]) {
	return { number: pr.number, title: pr.title, state: "open", draft: pr.draft, author: pr.author, head: pr.head, base: "main", created_at: pr.created_at, requested_reviewers: pr.requested_reviewers };
}

const pullTools = [
	tool({
		name: "pulls_list",
		label: "Pull requests",
		description: "List this repository's pull requests, newest first: number, title, author, branch, and requested reviewers.",
		namespace: NAMESPACES.pulls,
		readOnly: true,
		parameters: Type.Object({
			state: Type.Optional(stringEnum(["open", "closed", "all"], "Default open")),
			author: Type.Optional(Type.String({ description: "Only pull requests opened by this user" })),
			limit: limit(30),
		}),
		outputSchema: Type.Object({ pulls: Type.Array(PullSummary) }),
		run: ({ state = "open", author, limit: most = 30 }) => ({
			pulls: PULLS.filter((pr) => state !== "closed" && (author === undefined || pr.author === author)).slice(0, most).map(pullSummary),
		}),
	}),
	tool({
		name: "pulls_get",
		label: "Get pull request",
		description: "Get one pull request with its description, labels, size, and whether it can be merged without conflicts.",
		namespace: NAMESPACES.pulls,
		readOnly: true,
		parameters: Type.Object({ number: PullNumber }),
		outputSchema: Type.Object({
			...PullSummary.properties,
			body: Type.String(),
			labels: Type.Array(Type.String()),
			mergeable: Type.Boolean(),
			additions: Type.Integer(),
			deletions: Type.Integer(),
			changed_files: Type.Integer(),
		}),
		run: ({ number }) => {
			const pr = pull(number);
			const sum = (key: "additions" | "deletions") => pr.files.reduce((total, file) => total + file[key], 0);
			return { ...pullSummary(pr), body: pr.body, labels: pr.labels, mergeable: true, additions: sum("additions"), deletions: sum("deletions"), changed_files: pr.files.length };
		},
	}),
	tool({
		name: "pulls_list_files",
		label: "Pull request files",
		description: "List the files a pull request changes, with added and deleted line counts.",
		namespace: NAMESPACES.pulls,
		readOnly: true,
		parameters: Type.Object({ number: PullNumber }),
		outputSchema: Type.Object({
			files: Type.Array(Type.Object({ filename: Type.String(), status: Type.String(), additions: Type.Integer(), deletions: Type.Integer() })),
		}),
		run: ({ number }) => ({ files: pull(number).files }),
	}),
	tool({
		name: "pulls_list_reviews",
		label: "Pull request reviews",
		description: "List the reviews submitted on a pull request, oldest first.",
		namespace: NAMESPACES.pulls,
		readOnly: true,
		parameters: Type.Object({ number: PullNumber }),
		outputSchema: Type.Object({
			reviews: Type.Array(Type.Object({ id: Type.Integer(), author: Type.String(), state: Type.String(), submitted_at: Type.String(), body: Type.String() })),
		}),
		run: ({ number }) => ({ reviews: pull(number).reviews }),
	}),
	tool({
		name: "pulls_create_review",
		label: "Review pull request",
		description: "Submit a review on a pull request: approve it, request changes, or comment, with an optional summary and line comments.",
		namespace: NAMESPACES.pulls,
		readOnly: false,
		parameters: Type.Object({
			number: PullNumber,
			event: stringEnum(["APPROVE", "REQUEST_CHANGES", "COMMENT"], "The review's verdict"),
			body: Type.Optional(Type.String({ description: "Summary comment, Markdown" })),
			comments: Type.Optional(
				Type.Array(
					Type.Object({
						path: Type.String({ description: "File path in the pull request" }),
						line: Type.Integer({ minimum: 1, description: "Line in the file's new version" }),
						body: Type.String({ description: "Comment, Markdown" }),
					}),
					{ description: "Comments on specific lines" },
				),
			),
		}),
		outputSchema: Type.Object({ id: Type.Integer(), number: Type.Integer(), state: Type.String(), submitted_at: Type.String(), html_url: Type.String() }),
		run: (params) => {
			const pr = pull(params.number);
			const id = stableId(params);
			const state = { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" }[params.event];
			return { id, number: pr.number, state, submitted_at: NOW, html_url: `https://github.com/npm/node-semver/pull/${pr.number}#pullrequestreview-${id}` };
		},
	}),
	tool({
		name: "pulls_request_reviewers",
		label: "Request reviewers",
		description: "Ask collaborators to review a pull request.",
		namespace: NAMESPACES.pulls,
		readOnly: false,
		parameters: Type.Object({ number: PullNumber, reviewers: Type.Array(Type.String(), { description: "Usernames of collaborators" }) }),
		outputSchema: Type.Object({ number: Type.Integer(), requested_reviewers: Type.Array(Type.String()) }),
		run: ({ number, reviewers }) => {
			const pr = pull(number);
			const unknown = reviewers.filter((name) => !COLLABORATORS.includes(name));
			if (unknown.length > 0) throw new Error(`not collaborators on this repository: ${unknown.join(", ")}. Collaborators: ${COLLABORATORS.join(", ")}`);
			return { number: pr.number, requested_reviewers: [...new Set([...pr.requested_reviewers, ...reviewers])] };
		},
	}),
];

// --- Chat -------------------------------------------------------------------------------------------------------

const CHANNELS = [
	{ id: "C04SEMV", name: "semver", topic: "Maintaining node-semver", members: 9 },
	{ id: "C04RELS", name: "releases", topic: "Release announcements", members: 14 },
	{ id: "C05WEBS", name: "website", topic: "The range calculator site", members: 6 },
	{ id: "C03RAND", name: "random", topic: "Anything else", members: 21 },
];

const MESSAGES = [
	{ channel: "releases", at: "2026-11-26T10:05:40Z", user: "github-actions[bot]", text: "semver 7.7.3 was published to npm with the dist-tag latest." },
	{ channel: "semver", at: "2026-11-28T11:35:02Z", user: "mhallqvist", text: "Copyright year bump is in. Planning 7.7.4 for mid-December, so say if something should go in." },
	{ channel: "semver", at: "2026-11-28T15:02:19Z", user: "ana-rk", text: "#740 is ready for another look when someone has time." },
	{ channel: "semver", at: "2026-11-30T16:45:51Z", user: "tvoss", text: "Opened #746 as a draft. Lint is still unhappy, I'll fix it tomorrow." },
	{ channel: "website", at: "2026-11-20T09:12:33Z", user: "nadia-v", text: "The calculator's search box throws on Safari 16 for some people. It's in the error tracker." },
	{ channel: "website", at: "2026-11-20T09:40:08Z", user: "tvoss", text: "Thanks, I'll look after the release." },
	{ channel: "random", at: "2026-11-27T17:21:45Z", user: "hana-y", text: "Anyone going to the JS meetup on the 10th?" },
	{ channel: "random", at: "2026-11-27T17:30:12Z", user: "ana-rk", text: "I am!" },
];

const USERS = [
	{ id: "U01MHQ", name: "mhallqvist", display_name: "Maja Hallqvist", title: "Maintainer", timezone: "Europe/Stockholm" },
	{ id: "U01TVS", name: "tvoss", display_name: "Tobias Voss", title: "Maintainer", timezone: "Europe/Berlin" },
	{ id: "U02ANA", name: "ana-rk", display_name: "Ana R.", title: "Contributor", timezone: "America/Sao_Paulo" },
	{ id: "U02NDV", name: "nadia-v", display_name: "Nadia V.", title: "Docs and website", timezone: "America/Toronto" },
	{ id: "U03HNY", name: "hana-y", display_name: "Hana Y.", title: "Contributor", timezone: "Asia/Tokyo" },
	{ id: "U03DEV", name: "dev", display_name: "dev", title: "Developer", timezone: "UTC" },
];

/** A chat timestamp: seconds since the epoch, with microseconds, as message ids. */
function chatTs(at: string): string {
	return (Date.parse(at) / 1000).toFixed(6);
}

function channel(nameOrId: string) {
	const name = nameOrId.replace(/^#/, "");
	return find(CHANNELS, (candidate) => candidate.name === name || candidate.id === name, `channel "${nameOrId}" not found`);
}

const ChatMessage = Type.Object({ channel: Type.String(), ts: Type.String(), user: Type.String(), text: Type.String() });
const chatMessage = (message: (typeof MESSAGES)[number]) => ({ channel: message.channel, ts: chatTs(message.at), user: message.user, text: message.text });

const chatTools = [
	tool({
		name: "chat_list_channels",
		label: "Chat channels",
		description: "List the chat channels you can read, with their topics and member counts.",
		namespace: NAMESPACES.chat,
		readOnly: true,
		parameters: Type.Object({ query: Type.Optional(Type.String({ description: "Words that must appear in the channel's name or topic" })) }),
		outputSchema: Type.Object({ channels: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), topic: Type.String(), members: Type.Integer() })) }),
		run: ({ query }) => ({ channels: CHANNELS.filter((candidate) => matches(query, candidate.name, candidate.topic)) }),
	}),
	tool({
		name: "chat_read_channel",
		label: "Read channel",
		description: "Read the most recent messages of a channel, oldest first.",
		namespace: NAMESPACES.chat,
		readOnly: true,
		parameters: Type.Object({
			channel: Type.String({ description: 'Channel name, such as "semver", or id' }),
			before: Type.Optional(Type.String({ description: "Only messages older than this message ts" })),
			limit: limit(20),
		}),
		outputSchema: Type.Object({ channel: Type.String(), messages: Type.Array(ChatMessage) }),
		run: ({ channel: name, before, limit: most = 20 }) => {
			const { name: found } = channel(name);
			const messages = MESSAGES.filter((message) => message.channel === found && (before === undefined || Number(chatTs(message.at)) < Number(before)));
			return { channel: found, messages: messages.slice(-most).map(chatMessage) };
		},
	}),
	tool({
		name: "chat_search_messages",
		label: "Search chat",
		description: "Search messages across the channels you can read, newest first.",
		namespace: NAMESPACES.chat,
		readOnly: true,
		parameters: Type.Object({
			query: Type.String({ description: "Words that must all appear in the message" }),
			channel: Type.Optional(Type.String({ description: "Only this channel" })),
			from: Type.Optional(Type.String({ description: "Only messages by this user" })),
			limit: limit(20),
		}),
		outputSchema: Type.Object({ total: Type.Integer(), messages: Type.Array(ChatMessage) }),
		run: ({ query, channel: name, from, limit: most = 20 }) => {
			const only = name === undefined ? undefined : channel(name).name;
			const found = MESSAGES.filter((message) => (only === undefined || message.channel === only) && (from === undefined || message.user === from) && matches(query, message.text))
				.sort((a, b) => b.at.localeCompare(a.at));
			return { total: found.length, messages: found.slice(0, most).map(chatMessage) };
		},
	}),
	tool({
		name: "chat_post_message",
		label: "Post message",
		description: "Post a message to a channel, or reply in a message's thread.",
		namespace: NAMESPACES.chat,
		readOnly: false,
		parameters: Type.Object({
			channel: Type.String({ description: "Channel name or id" }),
			text: Type.String({ description: "Message, Markdown" }),
			thread_ts: Type.Optional(Type.String({ description: "Reply in the thread of this message ts" })),
		}),
		outputSchema: Type.Object({ channel: Type.String(), ts: Type.String(), thread_ts: Type.Union([Type.String(), Type.Null()]) }),
		run: (params) => ({ channel: channel(params.channel).name, ts: `${chatTs(NOW).slice(0, -6)}${String(stableId(params) % 1_000_000).padStart(6, "0")}`, thread_ts: params.thread_ts ?? null }),
	}),
	tool({
		name: "chat_list_users",
		label: "Chat members",
		description: "List the workspace's members with their role and time zone.",
		namespace: NAMESPACES.chat,
		readOnly: true,
		parameters: Type.Object({ query: Type.Optional(Type.String({ description: "Words that must appear in the member's name or title" })) }),
		outputSchema: Type.Object({
			users: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), display_name: Type.String(), title: Type.String(), timezone: Type.String() })),
		}),
		run: ({ query }) => ({ users: USERS.filter((user) => matches(query, user.name, user.display_name, user.title)) }),
	}),
];

// --- Error tracking ---------------------------------------------------------------------------------------------

const PROJECT = "calculator-web";

const ERROR_GROUPS = [
	{
		id: "CALC-4F",
		title: "TypeError: Cannot read properties of null (reading 'addEventListener')",
		culprit: "src/search.js in initSearch",
		level: "error",
		status: "unresolved",
		count: 214,
		users: 167,
		first_seen: "2026-11-18T13:02:41Z",
		last_seen: "2026-12-01T07:58:10Z",
		release: "web@2026.11.18",
		stacktrace: ["at initSearch (src/search.js:14:22)", "at boot (src/main.js:31:3)", "at HTMLDocument.<anonymous> (src/main.js:48:5)"],
		browsers: ["Safari 16.6", "Safari 16.5", "Mobile Safari 16.6"],
	},
	{
		id: "CALC-4C",
		title: "ChunkLoadError: Loading chunk 312 failed.",
		culprit: "src/app.js in loadChunk",
		level: "error",
		status: "unresolved",
		count: 38,
		users: 35,
		first_seen: "2026-11-18T13:20:07Z",
		last_seen: "2026-11-29T21:14:55Z",
		release: "web@2026.11.18",
		stacktrace: ["at loadChunk (src/app.js:88:11)", "at async showExamples (src/examples.js:9:18)"],
		browsers: ["Chrome 131", "Firefox 133"],
	},
	{
		id: "CALC-49",
		title: "SecurityError: Failed to read the 'localStorage' property from 'Window'",
		culprit: "src/settings.js in loadSettings",
		level: "warning",
		status: "resolved",
		count: 12,
		users: 9,
		first_seen: "2026-10-02T08:44:19Z",
		last_seen: "2026-11-03T16:30:02Z",
		release: "web@2026.10.01",
		stacktrace: ["at loadSettings (src/settings.js:5:30)", "at boot (src/main.js:22:3)"],
		browsers: ["Chrome 130"],
	},
];

const RELEASES = [
	{ version: "web@2026.11.18", created_at: "2026-11-18T12:55:00Z", new_issues: 2 },
	{ version: "web@2026.10.01", created_at: "2026-10-01T09:10:00Z", new_issues: 1 },
	{ version: "web@2026.08.20", created_at: "2026-08-20T14:32:00Z", new_issues: 0 },
];

const ProjectParam = Type.Optional(Type.String({ description: `Project slug (default "${PROJECT}")` }));
const ErrorGroupSummary = Type.Object({
	id: Type.String(),
	title: Type.String(),
	culprit: Type.String(),
	level: Type.String(),
	status: Type.String(),
	count: Type.Integer(),
	users: Type.Integer(),
	first_seen: Type.String(),
	last_seen: Type.String(),
});

function project(slug = PROJECT): string {
	if (slug !== PROJECT) throw new Error(`project "${slug}" not found. Projects: ${PROJECT}`);
	return slug;
}

function errorGroup(id: string) {
	return find(ERROR_GROUPS, (group) => group.id === id, `error group ${id} not found`);
}

function errorSummary(group: (typeof ERROR_GROUPS)[number]) {
	const { id, title, culprit, level, status, count, users, first_seen, last_seen } = group;
	return { id, title, culprit, level, status, count, users, first_seen, last_seen };
}

const errorTools = [
	tool({
		name: "errors_list_issues",
		label: "Error groups",
		description: "List a project's error groups, most frequent first: title, culprit, status, and how many events and users they had.",
		namespace: NAMESPACES.errors,
		readOnly: true,
		parameters: Type.Object({
			project: ProjectParam,
			status: Type.Optional(stringEnum(["unresolved", "resolved", "ignored", "all"], "Default unresolved")),
			query: Type.Optional(Type.String({ description: "Words that must appear in the title or culprit" })),
			limit: limit(25),
		}),
		outputSchema: Type.Object({ issues: Type.Array(ErrorGroupSummary) }),
		run: ({ project: slug, status = "unresolved", query, limit: most = 25 }) => {
			project(slug);
			const groups = ERROR_GROUPS.filter((group) => (status === "all" || group.status === status) && matches(query, group.title, group.culprit));
			return { issues: groups.sort((a, b) => b.count - a.count).slice(0, most).map(errorSummary) };
		},
	}),
	tool({
		name: "errors_get_issue",
		label: "Error group",
		description: "Get one error group with the stack trace of its latest event, its release, and the browsers it happens in.",
		namespace: NAMESPACES.errors,
		readOnly: true,
		parameters: Type.Object({ id: Type.String({ description: 'Error group id, for example "CALC-4F"' }) }),
		outputSchema: Type.Object({ ...ErrorGroupSummary.properties, release: Type.String(), stacktrace: Type.Array(Type.String()), browsers: Type.Array(Type.String()) }),
		run: ({ id }) => {
			const group = errorGroup(id);
			return { ...errorSummary(group), release: group.release, stacktrace: group.stacktrace, browsers: group.browsers };
		},
	}),
	tool({
		name: "errors_list_events",
		label: "Error events",
		description: "List the latest events of an error group, newest first: time, release, browser, and page.",
		namespace: NAMESPACES.errors,
		readOnly: true,
		parameters: Type.Object({ id: Type.String({ description: "Error group id" }), limit: limit(10, 50) }),
		outputSchema: Type.Object({
			events: Type.Array(Type.Object({ id: Type.String(), timestamp: Type.String(), release: Type.String(), browser: Type.String(), url: Type.String() })),
		}),
		run: ({ id, limit: most = 10 }) => {
			const group = errorGroup(id);
			const pages = ["/", "/?range=%5E1.2.3", "/?range=~2.0"];
			const events = Array.from({ length: Math.min(most, group.count, 5) }, (_, index) => ({
				id: createHash("sha1").update(`${group.id}/${index}`).digest("hex").slice(0, 32),
				timestamp: new Date(Date.parse(group.last_seen) - index * 5_400_000).toISOString().replace(/\.\d+Z$/, "Z"),
				release: group.release,
				browser: group.browsers[index % group.browsers.length]!,
				url: `https://calculator.example${pages[index % pages.length]}`,
			}));
			return { events };
		},
	}),
	tool({
		name: "errors_list_releases",
		label: "Error tracker releases",
		description: "List the releases the error tracker knows for a project, newest first, with the number of new error groups each introduced.",
		namespace: NAMESPACES.errors,
		readOnly: true,
		parameters: Type.Object({ project: ProjectParam, limit: limit(10) }),
		outputSchema: Type.Object({ releases: Type.Array(Type.Object({ version: Type.String(), created_at: Type.String(), new_issues: Type.Integer() })) }),
		run: ({ project: slug, limit: most = 10 }) => {
			project(slug);
			return { releases: RELEASES.slice(0, most) };
		},
	}),
	tool({
		name: "errors_update_issue",
		label: "Update error group",
		description: "Resolve, ignore, or reopen an error group, or assign it to a team member.",
		namespace: NAMESPACES.errors,
		readOnly: false,
		parameters: Type.Object({
			id: Type.String({ description: "Error group id" }),
			status: Type.Optional(stringEnum(["resolved", "ignored", "unresolved"], "New status")),
			assignee: Type.Optional(Type.String({ description: "Username to assign, or an empty string to unassign" })),
		}),
		outputSchema: Type.Object({ id: Type.String(), status: Type.String(), assignee: Type.Union([Type.String(), Type.Null()]) }),
		run: ({ id, status, assignee }) => {
			const group = errorGroup(id);
			if (assignee && !USERS.some((user) => user.name === assignee)) throw new Error(`user "${assignee}" not found`);
			return { id: group.id, status: status ?? group.status, assignee: assignee || null };
		},
	}),
];

// --- Wiki -------------------------------------------------------------------------------------------------------

const PAGES = [
	{
		id: "release-process",
		title: "Release process",
		updated_at: "2026-11-26T11:02:00Z",
		updated_by: "mhallqvist",
		body: [
			"# Release process",
			"",
			"Releases are cut by release-please.",
			"",
			"1. Merge the release pull request that release-please keeps open. It bumps the version and the changelog.",
			"2. The Release workflow publishes to npm with provenance and tags the commit.",
			"3. Post the release in #releases if the bot did not.",
			"",
			"Patch releases go out when something is ready. Majors are planned in a milestone first.",
		].join("\n"),
	},
	{
		id: "onboarding",
		title: "Onboarding",
		updated_at: "2026-09-04T08:15:00Z",
		updated_by: "tvoss",
		body: [
			"# Onboarding",
			"",
			"- Ask a maintainer for write access to the repository and the npm package.",
			"- Join #semver and #releases.",
			"- Add yourself to the on-call rotation after your first month.",
			"- Read CONTRIBUTING and the code of conduct in the repository.",
		].join("\n"),
	},
	{
		id: "on-call",
		title: "On-call",
		updated_at: "2026-07-12T19:40:00Z",
		updated_by: "mhallqvist",
		body: [
			"# On-call",
			"",
			"One maintainer is on call each week, Monday 09:00 UTC to Monday 09:00 UTC.",
			"On call covers failed npm publishes, security reports and outages of the range calculator site.",
			"Acknowledge a page within an hour. Write a short timeline in the incident when you resolve it.",
		].join("\n"),
	},
	{
		id: "security-reports",
		title: "Security reports",
		updated_at: "2026-03-18T10:05:00Z",
		updated_by: "tvoss",
		body: [
			"# Security reports",
			"",
			"Reports arrive through GitHub's private vulnerability reporting. Answer within three working days,",
			"fix in a private fork, and publish the advisory together with the patched release.",
		].join("\n"),
	},
	{
		id: "meeting-2026-11-24",
		title: "Maintainers meeting 2026-11-24",
		updated_at: "2026-11-24T16:20:00Z",
		updated_by: "ana-rk",
		body: [
			"# Maintainers meeting 2026-11-24",
			"",
			"- 7.7.3 goes out this week.",
			"- 7.7.4: whatever is ready by December 12.",
			"- 8.0.0: drop Node 18. No date yet.",
			"- Website: the search box errors on Safari 16. Tobias looks after the release.",
		].join("\n"),
	},
];

const PageSummary = Type.Object({ id: Type.String(), title: Type.String(), updated_at: Type.String(), updated_by: Type.String() });
const pageSummary = ({ id, title, updated_at, updated_by }: (typeof PAGES)[number]) => ({ id, title, updated_at, updated_by });

const wikiTools = [
	tool({
		name: "wiki_list_pages",
		label: "Wiki pages",
		description: "List the wiki's pages, most recently updated first, with who updated them last.",
		namespace: NAMESPACES.wiki,
		readOnly: true,
		parameters: Type.Object({ limit: limit(50) }),
		outputSchema: Type.Object({ pages: Type.Array(PageSummary) }),
		run: ({ limit: most = 50 }) => ({ pages: [...PAGES].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, most).map(pageSummary) }),
	}),
	tool({
		name: "wiki_search",
		label: "Search wiki",
		description: "Search the wiki's pages by text. Returns each matching page with a snippet.",
		namespace: NAMESPACES.wiki,
		readOnly: true,
		parameters: Type.Object({ query: Type.String({ description: "Words that must all appear in the page" }), limit: limit(10) }),
		outputSchema: Type.Object({ results: Type.Array(Type.Object({ id: Type.String(), title: Type.String(), snippet: Type.String() })) }),
		run: ({ query, limit: most = 10 }) => {
			const first = query.toLowerCase().split(/\s+/).find(Boolean) ?? "";
			const results = PAGES.filter((page) => matches(query, page.title, page.body)).slice(0, most).map((page) => ({
				id: page.id,
				title: page.title,
				snippet: page.body.split("\n").find((line) => line.toLowerCase().includes(first)) ?? page.body.split("\n")[0]!,
			}));
			return { results };
		},
	}),
	tool({
		name: "wiki_get_page",
		label: "Wiki page",
		description: "Get a wiki page's Markdown, by id or title.",
		namespace: NAMESPACES.wiki,
		readOnly: true,
		parameters: Type.Object({ page: Type.String({ description: "Page id or title" }) }),
		outputSchema: Type.Object({ ...PageSummary.properties, body: Type.String() }),
		run: ({ page }) => find(PAGES, (candidate) => candidate.id === page || candidate.title.toLowerCase() === page.toLowerCase(), `page "${page}" not found`),
	}),
	tool({
		name: "wiki_update_page",
		label: "Edit wiki page",
		description: "Replace a wiki page's Markdown, or create a page when none has this title.",
		namespace: NAMESPACES.wiki,
		readOnly: false,
		parameters: Type.Object({
			title: Type.String({ description: "Page title" }),
			body: Type.String({ description: "The page's new Markdown" }),
			summary: Type.Optional(Type.String({ description: "What changed, for the page history" })),
		}),
		outputSchema: Type.Object({ id: Type.String(), title: Type.String(), version: Type.Integer(), updated_at: Type.String(), created: Type.Boolean() }),
		run: ({ title }) => {
			const page = PAGES.find((candidate) => candidate.title.toLowerCase() === title.toLowerCase());
			const id = page?.id ?? title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
			return { id, title: page?.title ?? title, version: page ? 2 + (stableId(page.id) % 9) : 1, updated_at: NOW, created: page === undefined };
		},
	}),
];

// --- Package registry -------------------------------------------------------------------------------------------

interface RegistryPackage {
	readonly description: string;
	readonly license: string;
	readonly repository: string;
	readonly maintainers: readonly string[];
	readonly dependencies: Readonly<Record<string, string>>;
	readonly engines: Readonly<Record<string, string>>;
	/** Newest first: version, publish date, deprecation notice. */
	readonly versions: readonly (readonly [version: string, published: string, deprecated?: string])[];
	readonly weeklyDownloads: number;
	readonly advisories: readonly { id: string; severity: string; title: string; vulnerable_versions: string; patched_versions: string; published_at: string; url: string }[];
}

const PACKAGES: Readonly<Record<string, RegistryPackage>> = {
	semver: {
		description: "The semantic version parser used by npm.",
		license: "ISC",
		repository: "git+https://github.com/npm/node-semver.git",
		maintainers: ["mhallqvist", "tvoss"],
		dependencies: {},
		engines: { node: ">=10" },
		versions: [
			["7.7.3", "2026-11-26T10:04:51Z"],
			["7.7.2", "2026-06-02T13:18:09Z"],
			["7.7.1", "2026-02-10T09:41:30Z"],
			["7.7.0", "2025-11-02T15:12:44Z"],
			["7.6.3", "2025-10-08T08:55:21Z"],
			["7.6.2", "2025-09-29T11:20:03Z"],
			["7.6.1", "2025-09-19T17:03:58Z"],
			["7.6.0", "2025-08-12T10:48:15Z"],
			["7.5.4", "2023-07-07T21:10:32Z"],
			["7.5.3", "2023-06-22T20:04:12Z"],
			["7.5.2", "2023-06-15T20:58:02Z"],
			["7.5.1", "2023-05-12T15:55:01Z"],
		],
		weeklyDownloads: 412_318_904,
		advisories: [
			{
				id: "GHSA-c2qf-rxjj-qqgw",
				severity: "moderate",
				title: "semver vulnerable to Regular Expression Denial of Service",
				vulnerable_versions: ">=7.0.0 <7.5.2",
				patched_versions: ">=7.5.2",
				published_at: "2023-06-21T06:30:28Z",
				url: "https://github.com/advisories/GHSA-c2qf-rxjj-qqgw",
			},
		],
	},
	tap: {
		description: "A Test-Anything-Protocol library for JavaScript",
		license: "ISC",
		repository: "git+https://github.com/tapjs/tapjs.git",
		maintainers: ["isaacs"],
		dependencies: { "@isaacs/import-jsx": "^4.0.1", "foreground-child": "^2.0.0", nyc: "^15.1.0", "tap-mocha-reporter": "^5.0.3", "tap-parser": "^11.0.2" },
		engines: { node: ">=12" },
		versions: [
			["16.3.10", "2026-11-28T22:40:17Z"],
			["16.3.9", "2026-09-30T18:02:44Z"],
			["16.3.8", "2026-07-15T16:31:09Z"],
		],
		weeklyDownloads: 1_204_877,
		advisories: [],
	},
	eslint: {
		description: "An AST-based pattern checker for JavaScript.",
		license: "MIT",
		repository: "git+https://github.com/eslint/eslint.git",
		maintainers: ["eslintbot"],
		dependencies: { "@eslint/eslintrc": "^2.1.4", "@eslint/js": "8.57.1", espree: "^9.6.1", esquery: "^1.4.2" },
		engines: { node: "^12.22.0 || ^14.17.0 || >=16.0.0" },
		versions: [
			["8.57.1", "2024-09-17T18:31:04Z", "This version is no longer supported. Please see https://eslint.org/version-support for other options."],
			["8.57.0", "2024-02-23T20:10:38Z", "This version is no longer supported. Please see https://eslint.org/version-support for other options."],
		],
		weeklyDownloads: 48_662_310,
		advisories: [],
	},
};

const PackageName = Type.String({ description: 'Package name, for example "semver"' });

function registryPackage(name: string): RegistryPackage {
	const found = PACKAGES[name];
	if (!found) throw new Error(`package "${name}" not found`);
	return found;
}

const DOWNLOAD_PERIODS = { "last-day": [1, 1 / 7], "last-week": [7, 1], "last-month": [30, 30 / 7] } as const;

const registryTools = [
	tool({
		name: "registry_get_package",
		label: "Package",
		description: "Get a package's registry metadata: dist-tags, description, license, repository and maintainers.",
		namespace: NAMESPACES.registry,
		readOnly: true,
		parameters: Type.Object({ name: PackageName }),
		outputSchema: Type.Object({
			name: Type.String(),
			description: Type.String(),
			dist_tags: Type.Object({ latest: Type.String() }),
			license: Type.String(),
			repository: Type.String(),
			maintainers: Type.Array(Type.String()),
			modified: Type.String(),
		}),
		run: ({ name }) => {
			const pkg = registryPackage(name);
			const [latest, modified] = pkg.versions[0]!;
			return { name, description: pkg.description, dist_tags: { latest }, license: pkg.license, repository: pkg.repository, maintainers: [...pkg.maintainers], modified };
		},
	}),
	tool({
		name: "registry_list_versions",
		label: "Package versions",
		description: "List a package's published versions, newest first, with publish dates and deprecation notices.",
		namespace: NAMESPACES.registry,
		readOnly: true,
		parameters: Type.Object({ name: PackageName, limit: limit(20) }),
		outputSchema: Type.Object({
			name: Type.String(),
			versions: Type.Array(Type.Object({ version: Type.String(), published_at: Type.String(), deprecated: Type.Union([Type.String(), Type.Null()]) })),
		}),
		run: ({ name, limit: most = 20 }) => ({
			name,
			versions: registryPackage(name).versions.slice(0, most).map(([version, published_at, deprecated]) => ({ version, published_at, deprecated: deprecated ?? null })),
		}),
	}),
	tool({
		name: "registry_get_version",
		label: "Package version",
		description: "Get one published version of a package: tarball, integrity, size, dependencies, engines and provenance.",
		namespace: NAMESPACES.registry,
		readOnly: true,
		parameters: Type.Object({ name: PackageName, version: Type.String({ description: 'Exact version, for example "7.7.3"' }) }),
		outputSchema: Type.Object({
			name: Type.String(),
			version: Type.String(),
			published_at: Type.String(),
			tarball: Type.String(),
			integrity: Type.String(),
			unpacked_size: Type.Integer(),
			file_count: Type.Integer(),
			dependencies: Type.Record(Type.String(), Type.String()),
			engines: Type.Record(Type.String(), Type.String()),
			provenance: Type.Boolean(),
		}),
		run: ({ name, version }) => {
			const pkg = registryPackage(name);
			const [, published_at] = find(pkg.versions, ([candidate]) => candidate === version, `${name}@${version} not found`);
			const digest = createHash("sha512").update(`${name}@${version}`).digest();
			return {
				name,
				version,
				published_at,
				tarball: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
				integrity: `sha512-${digest.toString("base64")}`,
				unpacked_size: 90_000 + (digest.readUInt16BE(0) % 9_000),
				file_count: 48 + (digest[2]! % 8),
				dependencies: { ...pkg.dependencies },
				engines: { ...pkg.engines },
				provenance: published_at >= "2025",
			};
		},
	}),
	tool({
		name: "registry_download_stats",
		label: "Downloads",
		description: "Get a package's download count for the last day, week or month.",
		namespace: NAMESPACES.registry,
		readOnly: true,
		parameters: Type.Object({ name: PackageName, period: Type.Optional(stringEnum(["last-day", "last-week", "last-month"], "Default last-week")) }),
		outputSchema: Type.Object({ name: Type.String(), period: Type.String(), start: Type.String(), end: Type.String(), downloads: Type.Integer() }),
		run: ({ name, period = "last-week" }) => {
			const [days, weeks] = DOWNLOAD_PERIODS[period];
			const end = "2026-11-30";
			const start = new Date(Date.parse(end) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
			return { name, period, start, end, downloads: Math.round(registryPackage(name).weeklyDownloads * weeks) };
		},
	}),
	tool({
		name: "registry_list_advisories",
		label: "Security advisories",
		description: "List the security advisories that affect a package, with the vulnerable and patched version ranges.",
		namespace: NAMESPACES.registry,
		readOnly: true,
		parameters: Type.Object({ name: PackageName }),
		outputSchema: Type.Object({
			advisories: Type.Array(
				Type.Object({
					id: Type.String(),
					severity: Type.String(),
					title: Type.String(),
					vulnerable_versions: Type.String(),
					patched_versions: Type.String(),
					published_at: Type.String(),
					url: Type.String(),
				}),
			),
		}),
		run: ({ name }) => ({ advisories: [...registryPackage(name).advisories] }),
	}),
];

// --- On-call ----------------------------------------------------------------------------------------------------

const SCHEDULE = "semver-maintainers";
const SHIFTS = [
	{ user: "mhallqvist", start: "2026-11-24T09:00:00Z", end: "2026-12-01T09:00:00Z" },
	{ user: "tvoss", start: "2026-12-01T09:00:00Z", end: "2026-12-08T09:00:00Z" },
	{ user: "ana-rk", start: "2026-12-08T09:00:00Z", end: "2026-12-15T09:00:00Z" },
	{ user: "mhallqvist", start: "2026-12-15T09:00:00Z", end: "2026-12-22T09:00:00Z" },
	{ user: "tvoss", start: "2026-12-22T09:00:00Z", end: "2026-12-29T09:00:00Z" },
];
/** The shift on call at {@link NOW}. */
const CURRENT_SHIFT = 1;

/** Newest first. `triggered` and `acknowledged` incidents are open. */
const INCIDENTS = [
	{
		id: "INC-32",
		title: "Range calculator search box throws on Safari 16",
		status: "acknowledged",
		severity: "SEV4",
		created_at: "2026-11-20T09:15:00Z",
		resolved_at: null,
		assignee: "tvoss",
		timeline: [
			{ at: "2026-11-20T09:15:00Z", by: "nadia-v", note: "Opened from error group CALC-4F: search does not load for some Safari 16 users." },
			{ at: "2026-11-20T09:41:00Z", by: "tvoss", note: "Acknowledged. Not urgent, the rest of the site works. Fix after the release." },
		],
	},
	{
		id: "INC-31",
		title: "Range calculator site returns 503",
		status: "resolved",
		severity: "SEV3",
		created_at: "2026-11-18T13:41:00Z",
		resolved_at: "2026-11-18T14:26:00Z",
		assignee: "tvoss",
		timeline: [
			{ at: "2026-11-18T13:41:00Z", by: "uptime-check", note: "Paged: / returned 503 three times in a row." },
			{ at: "2026-11-18T13:49:00Z", by: "tvoss", note: "Acknowledged. The new deploy points at a bucket that does not exist." },
			{ at: "2026-11-18T14:26:00Z", by: "tvoss", note: "Resolved: rolled the bucket name back and redeployed." },
		],
	},
	{
		id: "INC-30",
		title: "npm publish of 7.7.2 failed: provenance statement rejected",
		status: "resolved",
		severity: "SEV3",
		created_at: "2026-06-02T12:58:00Z",
		resolved_at: "2026-06-02T13:20:00Z",
		assignee: "mhallqvist",
		timeline: [
			{ at: "2026-06-02T12:58:00Z", by: "release-workflow", note: "Paged: the Release workflow failed at npm publish." },
			{ at: "2026-06-02T13:05:00Z", by: "mhallqvist", note: "Acknowledged. The workflow lost its id-token permission in a refactor." },
			{ at: "2026-06-02T13:20:00Z", by: "mhallqvist", note: "Resolved: restored the permission and reran the publish." },
		],
	},
];

const IncidentSummary = Type.Object({
	id: Type.String(),
	title: Type.String(),
	status: Type.String(),
	severity: Type.String(),
	created_at: Type.String(),
	assignee: Type.String(),
});
const IncidentId = Type.String({ description: 'Incident id, for example "INC-31"' });
const ScheduleParam = Type.Optional(Type.String({ description: `Schedule name (default "${SCHEDULE}")` }));

function schedule(name = SCHEDULE): string {
	if (name !== SCHEDULE) throw new Error(`schedule "${name}" not found. Schedules: ${SCHEDULE}`);
	return name;
}

function incident(id: string) {
	return find(INCIDENTS, (candidate) => candidate.id === id, `incident ${id} not found`);
}

const oncallTools = [
	tool({
		name: "oncall_who_is_on_call",
		label: "On call now",
		description: "Who is on call now for a schedule, since when and until when, and who is next.",
		namespace: NAMESPACES.oncall,
		readOnly: true,
		parameters: Type.Object({ schedule: ScheduleParam }),
		outputSchema: Type.Object({
			schedule: Type.String(),
			user: Type.String(),
			since: Type.String(),
			until: Type.String(),
			next: Type.Object({ user: Type.String(), starts: Type.String() }),
		}),
		run: ({ schedule: name }) => {
			const now = SHIFTS[CURRENT_SHIFT]!;
			const next = SHIFTS[CURRENT_SHIFT + 1]!;
			return { schedule: schedule(name), user: now.user, since: now.start, until: now.end, next: { user: next.user, starts: next.start } };
		},
	}),
	tool({
		name: "oncall_get_schedule",
		label: "On-call schedule",
		description: "Get a schedule's shifts from the current one on, for the coming weeks.",
		namespace: NAMESPACES.oncall,
		readOnly: true,
		parameters: Type.Object({ schedule: ScheduleParam, weeks: Type.Optional(Type.Integer({ minimum: 1, maximum: 4, description: "Weeks to show (default 4)" })) }),
		outputSchema: Type.Object({
			schedule: Type.String(),
			timezone: Type.String(),
			shifts: Type.Array(Type.Object({ user: Type.String(), start: Type.String(), end: Type.String() })),
		}),
		run: ({ schedule: name, weeks = 4 }) => ({ schedule: schedule(name), timezone: "UTC", shifts: SHIFTS.slice(CURRENT_SHIFT, CURRENT_SHIFT + weeks) }),
	}),
	tool({
		name: "oncall_list_incidents",
		label: "Incidents",
		description: "List incidents, newest first, by status.",
		namespace: NAMESPACES.oncall,
		readOnly: true,
		parameters: Type.Object({
			status: Type.Optional(stringEnum(["open", "resolved", "all"], "open: triggered or acknowledged (default)")),
			limit: limit(20),
		}),
		outputSchema: Type.Object({ incidents: Type.Array(IncidentSummary) }),
		run: ({ status = "open", limit: most = 20 }) => ({
			incidents: INCIDENTS.filter((candidate) => status === "all" || (candidate.status === "resolved") === (status === "resolved"))
				.slice(0, most)
				.map(({ id, title, status: state, severity, created_at, assignee }) => ({ id, title, status: state, severity, created_at, assignee })),
		}),
	}),
	tool({
		name: "oncall_get_incident",
		label: "Incident",
		description: "Get an incident with its timeline.",
		namespace: NAMESPACES.oncall,
		readOnly: true,
		parameters: Type.Object({ id: IncidentId }),
		outputSchema: Type.Object({
			...IncidentSummary.properties,
			resolved_at: Type.Union([Type.String(), Type.Null()]),
			timeline: Type.Array(Type.Object({ at: Type.String(), by: Type.String(), note: Type.String() })),
		}),
		run: ({ id }) => incident(id),
	}),
	tool({
		name: "oncall_update_incident",
		label: "Update incident",
		description: "Acknowledge or resolve an incident, with an optional note for its timeline.",
		namespace: NAMESPACES.oncall,
		readOnly: false,
		parameters: Type.Object({
			id: IncidentId,
			action: stringEnum(["acknowledge", "resolve"], "What to do"),
			note: Type.Optional(Type.String({ description: "Note for the timeline" })),
		}),
		outputSchema: Type.Object({ id: Type.String(), status: Type.String() }),
		run: ({ id, action }) => {
			const found = incident(id);
			if (found.status === "resolved") throw new Error(`${found.id} is already resolved`);
			return { id: found.id, status: action === "resolve" ? "resolved" : "acknowledged" };
		},
	}),
];

const CATALOG: Readonly<Record<Catalog, readonly CatalogTool[]>> = {
	core: [],
	full: [...ciTools, ...pullTools, ...chatTools, ...errorTools, ...wikiTools, ...registryTools, ...oncallTools],
};

/** The names of the tools the catalog adds to the five services. */
export function catalogTools(catalog: Catalog): string[] {
	return CATALOG[catalog].map((entry) => entry.name);
}

/** Registers the catalog's tools with the services' exposure. */
export function registerCatalog(pi: ExtensionAPI, catalog: Catalog, exposure: ServiceExposure): void {
	for (const entry of CATALOG[catalog]) {
		pi.registerTool({
			name: entry.name,
			label: entry.label,
			description: entry.description,
			namespace: entry.namespace,
			exposure,
			annotations: entry.readOnly ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: false },
			parameters: entry.parameters,
			outputSchema: entry.outputSchema,
			async execute(_id, params) {
				const data = entry.run(params);
				return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], details: undefined, structuredContent: data };
			},
		});
	}
}
