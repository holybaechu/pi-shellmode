// The project's services as the model's tools: a CI service and an issue tracker, the way a team wires its agent to
// them (MCP servers or extensions). Each run gets its own state in a temp dir outside the work dir. The tools read
// and write it, nothing else does until the grader reads the tracker after the session.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { JsonValue } from "@earendil-works/pi-ai";
import type { AgentToolResult, ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ServiceExposure } from "./arms.ts";
import { type Catalog, catalogTools, NAMESPACES, registerCatalog, stringEnum } from "./catalog.ts";
import { type CiRun, ciRuns, jobLog, type SuiteFile, suiteResults, type Tree } from "./ci.ts";
import { ACTOR, applyUpdate, type Issue, type IssueUpdate, LABELS, trackerIssues } from "./issues.ts";
import type { Task } from "./tasks.ts";

const SERVICE_TOOLS = ["ci_list_runs", "ci_get_log", "issues_search", "issues_get", "issues_update"] as const;

/** Files in the state dir. */
const RUNS_FILE = "ci-runs.json";
const ISSUES_FILE = "issues.json";
/** One JSON line per successful `issues_update`, in order. */
const EVENTS_FILE = "issue-events.jsonl";

const PAGE_LINES = 1000;

export interface Services {
	/** The state dir. Graders read the tracker from here. */
	readonly dir: string;
	readonly runs: readonly CiRun[];
	/** A job's log, as `ci_get_log` pages it. */
	log(run: CiRun, job: string): string[];
	/** The names of the tools `extension` registers: the five services, then the catalog's. */
	readonly tools: readonly string[];
	/** Registers the tools, bound to this state, with this exposure. */
	extension(exposure: ServiceExposure): ExtensionFactory;
}

/** Writes a task's starting state to a fresh temp dir and returns the tools bound to it, with the catalog's tools. */
export async function createServices(task: Task, catalog: Catalog): Promise<Services> {
	const suites: Record<Tree, SuiteFile[]> = { snapshot: await suiteResults(undefined), checkout: await suiteResults(task.overlayDir) };
	const runs = ciRuns(task, suites);
	const dir = await mkdtemp(tmpdir() + sep);
	await writeFile(join(dir, RUNS_FILE), `${JSON.stringify(runs, null, 2)}\n`);
	await writeFile(join(dir, ISSUES_FILE), `${JSON.stringify(trackerIssues(task.id), null, 2)}\n`);
	await writeFile(join(dir, EVENTS_FILE), "");
	return {
		dir,
		runs,
		log: (run, job) => jobLog(run, job, suites),
		tools: [...SERVICE_TOOLS, ...catalogTools(catalog)],
		extension: (exposure) => (pi) => {
			registerTools(pi, dir, suites, exposure);
			registerCatalog(pi, catalog, exposure);
		},
	};
}

export async function removeServices(services: Services): Promise<void> {
	await rm(services.dir, { recursive: true, force: true, maxRetries: 5 });
}

/** Applies updates straight to the state, as the tool would. Only `verify-graders.ts` does this. */
export function applyUpdates(services: Services, updates: readonly IssueUpdate[]): void {
	for (const update of updates) {
		const error = updateIssue(services.dir, update);
		if (error) throw new Error(`reference update for #${update.number}: ${error}`);
	}
}

/** Runs one update against the state dir: rewrites the tracker and logs the event. Returns an error message or nothing. */
function updateIssue(dir: string, update: IssueUpdate): string | undefined {
	const at = new Date().toISOString();
	const result = applyUpdate(readIssues(dir), update, at);
	if ("error" in result) return result.error;
	// Synchronous, so concurrent calls (parallel tool calls, xargs -P, Promise.all in a script) cannot interleave.
	writeFileSync(join(dir, ISSUES_FILE), `${JSON.stringify(result.issues, null, 2)}\n`);
	appendFileSync(join(dir, EVENTS_FILE), `${JSON.stringify({ at, actor: ACTOR, ...update })}\n`);
	return undefined;
}

function readIssues(dir: string): Issue[] {
	return JSON.parse(readFileSync(join(dir, ISSUES_FILE), "utf8")) as Issue[];
}

function readRuns(dir: string): CiRun[] {
	return JSON.parse(readFileSync(join(dir, RUNS_FILE), "utf8")) as CiRun[];
}

const JobSchema = Type.Object({ name: Type.String(), status: Type.String() });
const RunSchema = Type.Object({
	id: Type.Integer(),
	branch: Type.String(),
	event: Type.String(),
	commit: Type.String(),
	message: Type.String(),
	author: Type.String(),
	started_at: Type.String(),
	status: Type.String(),
	jobs: Type.Array(JobSchema),
	failing_jobs: Type.Array(Type.String()),
});
const IssueSummarySchema = Type.Object({
	number: Type.Integer(),
	title: Type.String(),
	state: Type.String(),
	labels: Type.Array(Type.String()),
});
const IssueSchema = Type.Object({
	number: Type.Integer(),
	title: Type.String(),
	state: Type.String(),
	labels: Type.Array(Type.String()),
	author: Type.String(),
	created_at: Type.String(),
	body: Type.String(),
	comments: Type.Array(Type.Object({ author: Type.String(), created_at: Type.String(), body: Type.String() })),
	duplicate_of: Type.Union([Type.Integer(), Type.Null()]),
});

function registerTools(pi: ExtensionAPI, dir: string, suites: Readonly<Record<Tree, readonly SuiteFile[]>>, exposure: ServiceExposure): void {
	pi.registerTool({
		name: "ci_list_runs",
		label: "CI runs",
		description: "List recent CI workflow runs for this repository, newest first: run id, branch, commit, status, and which jobs failed.",
		namespace: NAMESPACES.ci,
		exposure,
		annotations: { readOnlyHint: true },
		parameters: Type.Object({
			branch: Type.Optional(Type.String({ description: "Only runs for this branch" })),
			status: Type.Optional(stringEnum(["success", "failure", "cancelled"], "Only runs with this conclusion")),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, description: "Most runs to return (default 10)" })),
		}),
		outputSchema: Type.Object({ runs: Type.Array(RunSchema) }),
		async execute(_id, params) {
			const runs = readRuns(dir)
				.filter((run) => (params.branch === undefined || run.branch === params.branch) && (params.status === undefined || run.status === params.status))
				.slice(0, params.limit ?? 10)
				.map((run) => ({
					id: run.id,
					branch: run.branch,
					event: run.event,
					commit: run.sha.slice(0, 7),
					message: run.message,
					author: run.author,
					started_at: run.startedAt,
					status: run.status,
					jobs: run.jobs.map((job) => ({ name: job.name, status: job.status })),
					failing_jobs: run.jobs.filter((job) => job.status === "failure").map((job) => job.name),
				}));
			const text =
				runs.length === 0
					? "No runs match."
					: runs
							.map((run) =>
								[
									`${run.id}  ${run.status.padEnd(9)}  ${run.branch}  (${run.event}, ${run.commit}, ${run.started_at.replace("T", " ").replace(/:\d\dZ$/, " UTC")}, @${run.author})`,
									`      ${run.message}`,
									...(run.failing_jobs.length > 0 ? [`      failing jobs: ${run.failing_jobs.join(", ")}`] : []),
								].join("\n"),
							)
							.join("\n");
			return result(text, { runs });
		},
	});

	pi.registerTool({
		name: "ci_get_log",
		label: "CI job log",
		description: `Fetch the log of one job of a CI run, up to ${PAGE_LINES} lines per call. A footer says how many lines remain and the offset to continue from.`,
		namespace: NAMESPACES.ci,
		exposure,
		annotations: { readOnlyHint: true },
		parameters: Type.Object({
			run_id: Type.Integer({ description: "Run id, from ci_list_runs" }),
			job: Type.String({ description: 'Job name, for example "lint"' }),
			offset: Type.Optional(Type.Integer({ minimum: 0, description: "Line to start from, 0-based (default 0)" })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: PAGE_LINES, description: `Lines to return (default and maximum ${PAGE_LINES})` })),
		}),
		outputSchema: Type.Object({
			run_id: Type.Integer(),
			job: Type.String(),
			offset: Type.Integer(),
			total_lines: Type.Integer(),
			remaining: Type.Integer(),
			next_offset: Type.Union([Type.Integer(), Type.Null()]),
			lines: Type.Array(Type.String()),
		}),
		async execute(_id, params) {
			const run = readRuns(dir).find((candidate) => candidate.id === params.run_id);
			if (!run) return failure(`run ${params.run_id} not found`);
			if (!run.jobs.some((job) => job.name === params.job)) {
				return failure(`run ${run.id} has no job "${params.job}". Jobs: ${run.jobs.map((job) => job.name).join(", ")}`);
			}
			const log = jobLog(run, params.job, suites);
			const offset = params.offset ?? 0;
			const lines = log.slice(offset, offset + (params.limit ?? PAGE_LINES));
			const end = offset + lines.length;
			const remaining = Math.max(0, log.length - end);
			const footer =
				lines.length === 0
					? `-- no lines at offset ${offset}; the log has ${log.length} lines --`
					: remaining > 0
						? `-- lines ${offset + 1}-${end} of ${log.length}; ${remaining} more, continue with offset ${end} --`
						: `-- lines ${offset + 1}-${end} of ${log.length}; end of log --`;
			return result([...lines, footer].join("\n"), {
				run_id: run.id,
				job: params.job,
				offset,
				total_lines: log.length,
				remaining,
				next_offset: remaining > 0 ? end : null,
				lines,
			});
		},
	});

	pi.registerTool({
		name: "issues_search",
		label: "Search issues",
		description: "Search this repository's issues by text, state and labels. Returns number, title, labels and state, newest first.",
		namespace: NAMESPACES.issues,
		exposure,
		annotations: { readOnlyHint: true },
		parameters: Type.Object({
			query: Type.Optional(Type.String({ description: "Words that must all appear in the title, body or comments" })),
			state: Type.Optional(stringEnum(["open", "closed", "all"], "Default open")),
			labels: Type.Optional(Type.Array(Type.String(), { description: "Only issues that have all of these labels" })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "Most issues to return (default 30)" })),
		}),
		outputSchema: Type.Object({ total: Type.Integer(), issues: Type.Array(IssueSummarySchema) }),
		async execute(_id, params) {
			const words = (params.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
			const state = params.state ?? "open";
			const matches = readIssues(dir)
				.filter((issue) => state === "all" || issue.state === state)
				.filter((issue) => (params.labels ?? []).every((label) => issue.labels.includes(label)))
				.filter((issue) => {
					const text = [issue.title, issue.body, ...issue.comments.map((comment) => comment.body)].join("\n").toLowerCase();
					return words.every((word) => text.includes(word));
				})
				.sort((a, b) => b.number - a.number);
			const issues = matches.slice(0, params.limit ?? 30).map(({ number, title, state: issueState, labels }) => ({ number, title, state: issueState, labels: [...labels] }));
			const text =
				issues.length === 0
					? "No issues match."
					: [
							...issues.map((issue) => `#${issue.number}  ${issue.state.padEnd(6)}  ${`[${issue.labels.join(", ")}]`.padEnd(24)}  ${issue.title}`),
							`${matches.length} issue${matches.length === 1 ? "" : "s"}${matches.length > issues.length ? `, showing ${issues.length}` : ""}`,
						].join("\n");
			return result(text, { total: matches.length, issues });
		},
	});

	pi.registerTool({
		name: "issues_get",
		label: "Get issue",
		description: "Get one issue with its full body and comments.",
		namespace: NAMESPACES.issues,
		exposure,
		annotations: { readOnlyHint: true },
		parameters: Type.Object({ number: Type.Integer({ description: "Issue number" }) }),
		outputSchema: IssueSchema,
		async execute(_id, params) {
			const issue = readIssues(dir).find((candidate) => candidate.number === params.number);
			return issue ? result(formatIssue(issue), issueData(issue)) : failure(`issue #${params.number} not found`);
		},
	});

	pi.registerTool({
		name: "issues_update",
		label: "Update issue",
		description: "Change an issue: add or remove labels, close or reopen it, comment on it, or close it as a duplicate of another issue.",
		namespace: NAMESPACES.issues,
		exposure,
		annotations: { readOnlyHint: false, destructiveHint: false },
		parameters: Type.Object({
			number: Type.Integer({ description: "Issue number" }),
			add_labels: Type.Optional(Type.Array(Type.String(), { description: `Labels to add. Existing labels: ${LABELS.join(", ")}` })),
			remove_labels: Type.Optional(Type.Array(Type.String(), { description: "Labels to remove" })),
			state: Type.Optional(stringEnum(["open", "closed"], "Close or reopen the issue")),
			comment: Type.Optional(Type.String({ description: "Comment to post, Markdown" })),
			duplicate_of: Type.Optional(Type.Integer({ description: "Close the issue as a duplicate of this issue number" })),
		}),
		outputSchema: IssueSchema,
		async execute(_id, params) {
			const error = updateIssue(dir, params);
			if (error) return failure(error);
			const issue = readIssues(dir).find((candidate) => candidate.number === params.number)!;
			const changes = [
				params.duplicate_of !== undefined ? `closed as a duplicate of #${params.duplicate_of}` : params.state === "closed" ? "closed" : params.state === "open" ? "reopened" : "",
				params.add_labels?.length ? `added ${params.add_labels.join(", ")}` : "",
				params.remove_labels?.length ? `removed ${params.remove_labels.join(", ")}` : "",
				params.comment !== undefined ? "commented" : "",
			].filter(Boolean);
			return result(`Updated #${issue.number}: ${changes.join("; ")}. Now ${issue.state}, labels [${issue.labels.join(", ")}].`, issueData(issue));
		},
	});
}

function issueData(issue: Issue) {
	return {
		number: issue.number,
		title: issue.title,
		state: issue.state,
		labels: [...issue.labels],
		author: issue.author,
		created_at: issue.createdAt,
		body: issue.body,
		comments: issue.comments.map((comment) => ({ author: comment.author, created_at: comment.createdAt, body: comment.body })),
		duplicate_of: issue.duplicateOf,
	};
}

function formatIssue(issue: Issue): string {
	const status = issue.duplicateOf !== null ? `closed as a duplicate of #${issue.duplicateOf}` : issue.state;
	const header = [
		`#${issue.number} ${issue.title}`,
		`${status} · labels: ${issue.labels.join(", ") || "none"} · opened by @${issue.author} on ${issue.createdAt.slice(0, 10)} · ${issue.comments.length} comment${issue.comments.length === 1 ? "" : "s"}`,
	];
	const comments = issue.comments.map((comment) => `--- @${comment.author} on ${comment.createdAt.slice(0, 10)}:\n${comment.body}`);
	return [...header, "", issue.body, ...(comments.length > 0 ? ["", ...comments] : [])].join("\n");
}

function result(text: string, structuredContent: JsonValue): AgentToolResult<undefined> {
	return { content: [{ type: "text", text }], details: undefined, structuredContent };
}

function failure(text: string): AgentToolResult<undefined> {
	return { content: [{ type: "text", text }], details: undefined, isError: true };
}
