// Dry-run model: a faux script per run that checks the arm's loadout and then solves the task with its reference
// solution, through the arm's own tools: it loads the deferred tools it calls directly with tool_search, reads the
// failing CI log (from the spilled files when the arm spills), runs the project's tests and keeps their failures, reads
// the tracker (the triage queue, or a long thread), updates it, reads a file and applies the file changes. A dry run
// thereby exercises the wiring, the services, the grader and the stats.
import assert from "node:assert/strict";
import { posix } from "node:path";
import {
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxToolCall,
	type JsonObject,
	type Message,
	type Tool,
	type ToolCall,
	type TranscriptContext,
	getSystemMessageText,
} from "@earendil-works/pi-ai";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";
import { shellmodeTools } from "../src/command.ts";
import { type Arm, type ArmName, loadout } from "./arms.ts";
import type { IssueUpdate } from "./issues.ts";
import type { FileChange } from "./tasks.ts";
import { telltale } from "./workspace.ts";

type Call = (name: string, args: JsonObject) => ToolCall;

/**
 * What a dry run does for one task: the reference solution, and what to read before applying it: the job log when
 * main is red, the test output when the project has a test command, and a long issue thread when the tracker has one.
 */
export interface DryRunPlan {
	/** The run's service and catalog tools. */
	readonly services: readonly string[];
	readonly changes: readonly FileChange[];
	readonly updates: readonly IssueUpdate[];
	readonly failingJob: FailingJob | undefined;
	/** The command that runs the project's tests, such as `npm test`, when the checkout has one. */
	readonly testCommand: string | undefined;
	readonly thread: Thread | undefined;
	/** The labels every issue the updates touch shares at the start: the queue to list before updating. None lists all open issues. */
	readonly queueLabels: readonly string[];
}

export interface FailingJob {
	readonly runId: number;
	readonly job: string;
	readonly lines: number;
}

/** An issue too long to read whole, and the issues it links that the reference updates touch. */
export interface Thread {
	readonly number: number;
	readonly mentions: readonly number[];
}

/** One assistant message: its tool calls, or how to make them from the previous step's results, and a check on their results' text. */
interface Step {
	readonly calls: readonly ToolCall[] | ((previous: readonly string[]) => readonly ToolCall[]);
	check(texts: readonly string[]): void;
}

/**
 * How an arm reads one file, and writes every change of a solution. `apply` returns batches: each batch is one
 * assistant message, and batches run in order, so chunks of one file written by separate bash calls stay ordered.
 */
interface FileStrategy {
	read(path: string): ToolCall;
	apply(changes: readonly FileChange[]): ToolCall[][];
}

/**
 * How an arm reaches the CI and the tracker: as declared tools, as declared tools whose long results it greps from
 * the spilled files, as `tool` in bash or in PowerShell, or from a codemode script.
 */
type ServiceRoute = "native" | "spilled" | "shellmode" | "shellmode-powershell" | "codemode";

const DELIMITER = "EOF_7Q2X";

/**
 * Pi runs `bash.exe -c <command>`. On Windows, Git Bash cuts a command line past about 8,190 characters without an
 * error (measured with Git for Windows' bin/bash.exe and usr/bin/bash.exe alike), so every bash command stays below this.
 */
const COMMAND_LIMIT = 7_000;

/**
 * Pi passes a powershell command as one argument, and Windows caps a command line at 32,767 characters after quoting,
 * which doubles each double quote and the backslashes before one. Every powershell command stays below this, counted
 * by {@link quotedLength}.
 */
const POWERSHELL_LIMIT = 30_000;

/**
 * Raw bytes per heredoc chunk. Payloads go through base64 because Git Bash also halves runs of backslashes in a
 * `-c` argument, quoted heredocs included, which would corrupt files such as semver's regex source.
 */
const CHUNK_BYTES = 4_500;

/** Lines per `ci_get_log` page. */
const PAGE_LINES = 1000;

/** The CI and tracker tools the native routes call, which a deferred arm loads first. */
const CI_TOOLS = ["ci_list_runs", "ci_get_log"];
const TRACKER_TOOLS = ["issues_search", "issues_get", "issues_update"];

interface Route {
	readonly services: ServiceRoute;
	readonly files: (call: Call) => FileStrategy;
}

const ROUTES: Record<ArmName, Route> = {
	default: { services: "native", files: stockFiles },
	"bash-edit": {
		services: "native",
		files: (call) => ({
			read: (path) => call("bash", { command: `cat ${shellPath(path)}` }),
			apply: (changes) => {
				const edits = changes.flatMap((change) =>
					change.before === undefined ? [] : [call("edit", { path: change.path, edits: lineEdits(change.path, change.before, change.after) })],
				);
				const writes = bashBatches(call, changes.filter((change) => change.before === undefined).flatMap(heredocWrites));
				return [...(edits.length > 0 ? [edits] : []), ...writes];
			},
		}),
	},
	bash: {
		services: "native",
		files: (call) => ({
			read: (path) => call("bash", { command: `cat ${shellPath(path)}` }),
			apply: (changes) => bashBatches(call, changes.flatMap(heredocWrites)),
		}),
	},
	"shellmode-tool-edit": { services: "shellmode", files: catAndToolEdit },
	"codemode-on": { services: "codemode", files: codemodeFiles },
	"codemode-only": { services: "codemode", files: codemodeFiles },
	"codemode-only-cap": { services: "codemode", files: codemodeFiles },
	"tool-search": { services: "native", files: stockFiles },
	spill: { services: "spilled", files: stockFiles },
	"search-spill": { services: "spilled", files: stockFiles },
	shellmode: { services: "shellmode", files: (call) => catAndToolWrite(call, blockEdit) },
	"shellmode-edit-declared": {
		services: "shellmode",
		files: (call) => ({ ...stockFiles(call), read: (path) => call("bash", { command: `cat ${shellPath(path)}` }) }),
	},
	"shellmode-powershell": { services: "shellmode-powershell", files: powershellFiles },
	"shellmode-deferred": { services: "shellmode", files: (call) => catAndToolWrite(call, blockEdit) },
	"shellmode-0.1.0-deferred": { services: "shellmode", files: (call) => catAndToolWrite(call, blockEdit) },
	"shellmode-0.1.0-codemode": { services: "shellmode", files: (call) => catAndToolWrite(call, blockEdit) },
};

/** Arms whose Shellmode leaves deferred tools out of its section and Pi's `mcp_servers` section as Pi wrote it. */
const SHELLMODE_0_1_0: readonly ArmName[] = ["shellmode-0.1.0-deferred", "shellmode-0.1.0-codemode"];

/** read to read, write for new files, edit for changed ones. */
function stockFiles(call: Call): FileStrategy {
	return {
		read: (path) => call("read", { path }),
		apply: (changes) => [
			changes.map((change) =>
				change.before === undefined
					? call("write", { path: change.path, content: change.after })
					: call("edit", { path: change.path, edits: lineEdits(change.path, change.before, change.after) }),
			),
		],
	};
}

/** cat to read, heredocs for new files, `tool edit` for changed ones. */
function catAndToolEdit(call: Call): FileStrategy {
	return {
		read: (path) => call("bash", { command: `cat ${shellPath(path)}` }),
		apply: (changes) =>
			bashBatches(
				call,
				changes.flatMap((change) => (change.before === undefined ? heredocWrites(change) : toolEditCommands(change, change.before, jsonEdit))),
			),
	};
}

/** cat to read, `tool write` for new files, `tool edit` in the given form for changed ones. */
function catAndToolWrite(call: Call, form: EditForm): FileStrategy {
	return {
		read: (path) => call("bash", { command: `cat ${shellPath(path)}` }),
		apply: (changes) =>
			bashBatches(
				call,
				changes.flatMap((change) =>
					change.before === undefined
						? [toolCommand("write", { path: change.path, content: change.after })]
						: toolEditCommands(change, change.before, form),
				),
			),
	};
}

/** Get-Content to read, here-strings piped to `tool write` for new files and to `tool edit` for changed ones. */
function powershellFiles(call: Call): FileStrategy {
	return {
		read: (path) => call("powershell", { command: `Get-Content -Raw -Encoding UTF8 ${shellPath(path)}` }),
		apply: (changes) =>
			powershellBatches(
				call,
				changes.flatMap((change) =>
					change.before === undefined ? [powershellWrite(change)] : toolEditCommands(change, change.before, hereStringEdit, powershellFits),
				),
			),
	};
}

/** One codemode script reads, one applies every change. */
function codemodeFiles(call: Call): FileStrategy {
	return {
		read: (path) => call("codemode", { code: `return await tools.read(${JSON.stringify({ path })})` }),
		apply: (changes) => [
			[
				call("codemode", {
					code: [
						...changes.map((change) =>
							change.before === undefined
								? `await tools.write(${JSON.stringify({ path: change.path, content: change.after })})`
								: `await tools.edit(${JSON.stringify({ path: change.path, edits: lineEdits(change.path, change.before, change.after) })})`,
						),
						`return "applied ${changes.length} changes"`,
					].join("\n"),
				}),
			],
		],
	};
}

/**
 * The faux responses for one run: check the declared tools, then send one assistant message per step, each after
 * checking the results of the step before it, and stop.
 */
export function dryRunScript(arm: Arm, plan: DryRunPlan): FauxResponseStep[] {
	let ids = 0;
	const call: Call = (name, args) => fauxToolCall(name, args, { id: `call-${++ids}` });
	const route = ROUTES[arm.name];
	// `tool` calls deferred tools as they are. The routes that call them directly load them first.
	const loads = arm.services === "deferred" && (route.services === "native" || route.services === "spilled");
	const load = (names: readonly string[]) => (loads ? [searchStep(call, names)] : []);
	const steps = [
		...(plan.failingJob ? [...load(CI_TOOLS), ...ciSteps(route.services, call, plan.failingJob)] : []),
		...(plan.testCommand ? [testStep(route.services, call, plan.testCommand)] : []),
		...(plan.updates.length > 0
			? [
					...load(TRACKER_TOOLS),
					...(plan.thread ? threadSteps(route.services, call, plan.thread) : [queueStep(route.services, call, plan.updates, plan.queueLabels)]),
					updateStep(route.services, call, plan.updates),
				]
			: []),
		...(plan.changes.length > 0 ? fileSteps(route.files(call), plan.changes) : []),
	];
	assert.ok(steps.length > 0, "the plan has nothing to do");
	let sent: readonly ToolCall[] = [];
	const reply = (step: Step | undefined, previous: readonly string[]) => {
		if (!step) return fauxAssistantMessage("Done.");
		sent = typeof step.calls === "function" ? step.calls(previous) : step.calls;
		return fauxAssistantMessage([...sent], { stopReason: "toolUse" });
	};
	return [
		(context: TranscriptContext) => {
			checkLoadout(arm, plan.services, context.messages);
			return reply(steps[0], []);
		},
		...steps.map((step, index) => (context: TranscriptContext) => {
			const texts = sent.map((sentCall) => resultText(context.messages, sentCall));
			step.check(texts);
			return reply(steps[index + 1], texts);
		}),
	];
}

/** Loads deferred tools by name, one `tool_search` call each, as a model that knows their names would. */
function searchStep(call: Call, names: readonly string[]): Step {
	return {
		calls: names.map((name) => call("tool_search", { query: name, limit: 1 })),
		check: (texts) => {
			names.forEach((name, index) => assert.match(texts[index] ?? "", new RegExp(`^Loaded 1 tool\\b[^]*\\n- ${name}: `), `tool_search for ${name}`));
		},
	};
}

/** Find main's failing run, then page through its failing job's log and keep the failures. */
function ciSteps(route: ServiceRoute, call: Call, failing: FailingJob): Step[] {
	const listed = (text: string) => assert.match(text, new RegExp(`${failing.runId}\\s+failure`), `main's runs:\n${text}`);
	const found = (text: string) => assert.match(text, /not ok \d+ - /, "the log, filtered for failures");
	const offsets = Array.from({ length: Math.ceil(failing.lines / PAGE_LINES) }, (_, page) => page * PAGE_LINES);
	const list = () => call("ci_list_runs", { branch: "main", limit: 5 });
	const pages = () => offsets.map((offset) => call("ci_get_log", { run_id: failing.runId, job: failing.job, offset }));
	switch (route) {
		case "native":
			return [
				{ calls: [list()], check: ([text = ""]) => listed(text) },
				{ calls: pages(), check: (texts) => found(texts.join("\n")) },
			];
		case "spilled": {
			// A page over the spill limit comes back as a notice; a shorter one, such as a log's last page, comes back whole.
			const spilled = (text: string) => /lines omitted/.test(text);
			let whole = "";
			return [
				{ calls: [list()], check: ([text = ""]) => listed(text) },
				{
					calls: pages(),
					check: (texts) => {
						assert.ok(texts.some(spilled), "no page of the log spilled");
						for (const text of texts) {
							if (spilled(text)) checkSpillNotice(text);
							else assert.ok(text.split("\n").length <= DEFAULT_MAX_LINES && Buffer.byteLength(text) <= DEFAULT_MAX_BYTES, "a long page came back whole");
						}
					},
				},
				{
					calls: (texts) => {
						whole = texts.filter((text) => !spilled(text)).join("\n");
						const files = texts.filter(spilled).map((notice) => `'${spilledFile(notice)}'`);
						return [call("bash", { command: `grep -h -A12 'not ok' ${files.join(" ")}` })];
					},
					check: ([text = ""]) => found(`${text}\n${whole}`),
				},
			];
		}
		case "shellmode": {
			const pages = `for offset in ${offsets.join(" ")}; do tool ci_get_log --run_id ${failing.runId} --job '${failing.job}' --offset "$offset"; done`;
			return [
				{ calls: [call("bash", { command: "tool ci_list_runs --branch main --limit 5" })], check: ([text = ""]) => listed(text) },
				{ calls: [call("bash", { command: `${pages} | grep -A12 'not ok'` })], check: ([text = ""]) => found(text) },
			];
		}
		case "shellmode-powershell": {
			const pages = `${offsets.join(",")} | ForEach-Object { tool ci_get_log --run_id ${failing.runId} --job '${failing.job}' --offset $_ }`;
			return [
				{ calls: [call("powershell", { command: "tool ci_list_runs --branch main --limit 5" })], check: ([text = ""]) => listed(text) },
				// PowerShell 7 prints a match's MatchInfo with ANSI emphasis, so this prints its lines instead.
				{
					calls: [call("powershell", { command: `${pages} | Select-String -Pattern 'not ok' -Context 0,12 | ForEach-Object { $_.Line; $_.Context.PostContext }` })],
					check: ([text = ""]) => found(text),
				},
			];
		}
		case "codemode": {
			const code = [
				'const { runs } = await tools.ci_list_runs({ branch: "main", limit: 5 })',
				'const run = runs.find((candidate) => candidate.status === "failure")',
				"const lines = []",
				"for (let offset = 0; offset !== null; ) {",
				"  const page = await tools.ci_get_log({ run_id: run.id, job: run.failing_jobs[0], offset })",
				"  lines.push(...page.lines)",
				"  offset = page.next_offset",
				"}",
				'return [`${run.id}  failure`, ...lines.filter((line) => /not ok|found:|wanted:/.test(line))].join("\\n")',
			].join("\n");
			return [
				{
					calls: [call("codemode", { code })],
					check: ([text = ""]) => {
						listed(text);
						found(text);
					},
				},
			];
		}
	}
}

/** Run the project's tests through the arm's shell and keep the failures, which sit in the middle of a long output. */
function testStep(route: ServiceRoute, call: Call, command: string): Step {
	const found = ([text = ""]: readonly string[]) => assert.match(text, /not ok \d+ - /, `the test output, filtered for failures:\n${text.slice(0, 500)}`);
	// grep's status ends the pipeline, so the failing test command does not fail the call.
	const filtered = `${command} 2>&1 | grep -A20 'not ok'`;
	switch (route) {
		case "native":
		case "spilled":
		case "shellmode":
			return { calls: [call("bash", { command: filtered })], check: found };
		case "shellmode-powershell":
			// npm exits 1 on the failing tests, and Pi reports a call that ends with a nonzero $LASTEXITCODE as failed.
			return {
				calls: [
					call("powershell", {
						command: `${command} | Select-String -Pattern 'not ok' -Context 0,20 | ForEach-Object { $_.Line; $_.Context.PostContext }\n$global:LASTEXITCODE = 0`,
					}),
				],
				check: found,
			};
		case "codemode":
			return { calls: [call("codemode", { code: `return await tools.bash(${JSON.stringify({ command: filtered })})` })], check: found };
	}
}

/** Prints the issue numbers its input mentions, one per line. */
const MENTIONS = "grep -o '#[0-9][0-9]*' | sort -u";

/** Read a long issue through the arm and find the issues it links. A spilled arm greps the file the notice names. */
function threadSteps(route: ServiceRoute, call: Call, thread: Thread): Step[] {
	const found = ([text = ""]: readonly string[]) => {
		assert.equal(telltale(text), undefined, `#${thread.number} says "${telltale(text)}"`);
		for (const number of thread.mentions) assert.match(text, new RegExp(`#${number}\\b`), `#${number} in #${thread.number}`);
	};
	const read = () => call("issues_get", { number: thread.number });
	switch (route) {
		case "native":
			return [{ calls: [read()], check: found }];
		case "spilled":
			return [
				{ calls: [read()], check: ([notice = ""]) => checkSpillNotice(notice) },
				{ calls: ([notice = ""]) => [call("bash", { command: `cat '${spilledFile(notice)}' | ${MENTIONS}` })], check: found },
			];
		case "shellmode":
			return [{ calls: [call("bash", { command: `tool issues_get --number ${thread.number} | ${MENTIONS}` })], check: found }];
		case "shellmode-powershell":
			return [
				{
					calls: [
						call("powershell", {
							command: `tool issues_get --number ${thread.number} | Select-String -Pattern '#\\d+' -AllMatches | ForEach-Object { $_.Matches.Value } | Sort-Object -Unique`,
						}),
					],
					check: found,
				},
			];
		case "codemode": {
			const code = [
				`const issue = await tools.issues_get({ number: ${thread.number} })`,
				'const text = [issue.body, ...issue.comments.map((comment) => comment.body)].join("\\n")',
				'return [...new Set(text.match(/#\\d+/g))].sort().join("\\n")',
			].join("\n");
			return [{ calls: [call("codemode", { code })], check: found }];
		}
	}
}

/** Check that the texts mention every updated issue. */
const mentionsAll = (updates: readonly IssueUpdate[], what: string) => (texts: readonly string[]) => {
	for (const { number } of updates) assert.match(texts.join("\n"), new RegExp(`#${number}\\b`), `#${number} ${what}`);
};

/** List the queue the updates work through, by the labels its issues share, and open its first issue. */
function queueStep(route: ServiceRoute, call: Call, updates: readonly IssueUpdate[], labels: readonly string[]): Step {
	const first = updates[0]!.number;
	const check = mentionsAll(updates, "in the queue");
	const filter = labels.length > 0 ? ` --labels '${JSON.stringify(labels)}'` : "";
	switch (route) {
		case "native":
		case "spilled":
			return { calls: [call("issues_search", labels.length > 0 ? { labels: [...labels] } : {}), call("issues_get", { number: first })], check };
		case "shellmode":
			return { calls: [call("bash", { command: `tool issues_search${filter} && tool issues_get --number ${first}` })], check };
		case "shellmode-powershell":
			return { calls: [call("powershell", { command: `tool issues_search${filter}; tool issues_get --number ${first}` })], check };
		case "codemode": {
			const code = [
				`const { issues } = await tools.issues_search(${labels.length > 0 ? `{ labels: ${JSON.stringify(labels)} }` : "{}"})`,
				`const first = await tools.issues_get({ number: ${first} })`,
				'return issues.map((issue) => `#${issue.number} ${issue.title}`).join("\\n") + "\\n\\n" + first.body',
			].join("\n");
			return { calls: [call("codemode", { code })], check };
		}
	}
}

/** Apply every tracker update: parallel calls, one shell loop or one script. */
function updateStep(route: ServiceRoute, call: Call, updates: readonly IssueUpdate[]): Step {
	const check = mentionsAll(updates, "updated");
	switch (route) {
		case "native":
		case "spilled":
			return { calls: updates.map((update) => call("issues_update", { ...update } as JsonObject)), check };
		case "shellmode": {
			// Every line ends in a newline, or `read` skips the last one.
			const jsonLines = updates.map((update) => `${JSON.stringify(update)}\n`).join("");
			const loop = `while IFS= read -r update; do printf '%s' "$update" | tool issues_update - || exit 1; done`;
			return { calls: [call("bash", { command: `base64 -d <<'${DELIMITER}' | ${loop}\n${base64(jsonLines)}\n${DELIMITER}` })], check };
		}
		case "shellmode-powershell": {
			const batches = powershellBatches(call, updates.map((update) => hereString("tool issues_update -", JSON.stringify(update))));
			assert.equal(batches.length, 1, "the tracker updates fit one powershell call");
			return { calls: batches[0]!, check };
		}
		case "codemode": {
			const code = [
				`const updates = ${JSON.stringify(updates)}`,
				"const done = []",
				"for (const update of updates) {",
				"  const issue = await tools.issues_update(update)",
				'  done.push(`#${issue.number} ${issue.state} [${issue.labels.join(", ")}]`)',
				"}",
				'return done.join("\\n")',
			].join("\n");
			return { calls: [call("codemode", { code })], check };
		}
	}
}

/** Read the smallest file the solution changes and check it came back, then apply the solution batch by batch. */
function fileSteps(strategy: FileStrategy, changes: readonly FileChange[]): Step[] {
	const probe = changes
		.filter((change): change is FileChange & { before: string } => change.before !== undefined)
		.sort((a, b) => a.before.length - b.before.length)[0];
	assert.ok(probe, "the solution changes no existing file to read first");
	const snippet = longestLine(probe.before.split("\n").slice(0, 40));
	return [
		{
			calls: [strategy.read(probe.path)],
			check: ([text = ""]) => assert.ok(text.includes(snippet), `reading ${probe.path} returned:\n${text.slice(0, 500)}`),
		},
		...strategy.apply(changes).map((calls): Step => ({ calls, check: () => {} })),
	];
}

/** A spill notice: short, blind, and naming the file that holds the whole result. */
function checkSpillNotice(notice: string): void {
	assert.match(notice, /lines omitted/, `not a spill notice:\n${notice.slice(0, 500)}`);
	assert.ok(notice.length < 8_000, `the notice is ${notice.length} characters`);
	assert.equal(telltale(notice), undefined, `the notice says "${telltale(notice)}"`);
	spilledFile(notice);
}

/** The absolute path, with forward slashes, that a spill notice names. */
function spilledFile(notice: string): string {
	const path = /((?:[A-Za-z]:)?\/[^\s'"]+\.txt)\b/.exec(notice)?.[1];
	assert.ok(path, `no file in the notice:\n${notice.slice(0, 500)}`);
	return path;
}

/**
 * The model must see exactly the arm's tools, Shellmode's `tool` must list exactly the callable ones in each declared
 * shell, and its edit guidance must name the edit tool the way the model reaches it. Shellmode after 0.1.0 also lists
 * deferred services by namespace and points Pi's `mcp_servers` section at `tool`.
 */
function checkLoadout(arm: Arm, services: readonly string[], messages: readonly Message[]): void {
	const expected = loadout(arm, services);
	const tools = declaredTools(messages);
	assert.deepEqual([...tools.keys()].sort(), [...expected.declared].sort(), `${arm.name}: declared tools`);
	const grouping = arm.shellmode && !SHELLMODE_0_1_0.includes(arm.name);
	const system = messages.flatMap((message) => (message.role === "system" ? [getSystemMessageText(message)] : [])).join("\n\n");
	// Shellmode's deferred arms carry an emulated mcp_servers section, as Pi's MCP extension would write it.
	const servers = /<mcp_servers>\n([^]*?)\n<\/mcp_servers>/.exec(system)?.[1];
	const emulatesMcp = arm.shellmode && arm.services === "deferred";
	assert.equal(servers !== undefined, emulatesMcp, `${arm.name}: an mcp_servers section`);
	if (servers !== undefined) {
		assert.equal(/ \((?:tool_search|codemode)\)/.test(servers), !grouping, `${arm.name}: reach labels in the mcp_servers section:\n${servers}`);
		assert.equal(servers.includes("`tool --list` finds them"), grouping, `${arm.name}: the mcp_servers section points at tool:\n${servers}`);
	}
	for (const shell of ["bash", "powershell"]) {
		const description = tools.get(shell)?.description;
		if (description === undefined) continue;
		assert.equal(description.includes("\n\nThis shell has a `tool` command"), arm.shellmode, `${arm.name}: Shellmode section in the ${shell} description`);
		if (!arm.shellmode) continue;
		const [toolLines = "", groupLines = ""] = description.split(/\nMore tools, by namespace\. .*\n/);
		const listed = [...toolLines.slice(toolLines.lastIndexOf("\nTools:\n")).matchAll(/^- ([\w-]+)[ :]/gm)].map((match) => match[1]);
		// tool_search is model-only, so `tool` cannot call it.
		const active = expected.active.filter((name) => name !== "tool_search");
		const callable = shellmodeTools(active.map((name) => ({ name, description: "", parameters: {} }))).map((tool) => tool.name);
		assert.deepEqual(listed.sort(), callable.sort(), `${arm.name}: tools listed for the tool command in ${shell}`);
		const groups = [...groupLines.matchAll(/^- (\w+) \((\d+) tools?\)/gm)].map(([, name, count]) => `${name} ${count}`);
		const expectedGroups = grouping && arm.services === "deferred" ? namespaceCounts(services) : [];
		assert.deepEqual(groups.sort(), expectedGroups.sort(), `${arm.name}: namespaces listed for the tool command in ${shell}`);
		const editNamed = /^- Make code changes with (`tool edit`|the `edit` tool)/m.exec(description)?.[1];
		const editExpected = !expected.active.includes("edit") ? undefined : expected.declared.includes("edit") ? "the `edit` tool" : "`tool edit`";
		assert.equal(editNamed, editExpected, `${arm.name}: edit guidance in ${shell}`);
	}
}

/** `<namespace> <tools>` for each namespace of the tools. Each bench tool's name begins with its namespace and `_`. */
function namespaceCounts(names: readonly string[]): string[] {
	const counts = new Map<string, number>();
	for (const name of names) {
		const namespace = name.slice(0, name.indexOf("_"));
		counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
	}
	return [...counts].map(([namespace, count]) => `${namespace} ${count}`);
}

/** Replays the transcript's tool declarations, as the provider receives them. */
function declaredTools(messages: readonly Message[]): Map<string, Tool> {
	const tools = new Map<string, Tool>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
		for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool);
	}
	return tools;
}

function resultText(messages: readonly Message[], call: ToolCall): string {
	const result = messages.find((message) => message.role === "toolResult" && message.toolCallId === call.id);
	assert.ok(result && result.role === "toolResult", `no result for ${call.name} call ${call.id}`);
	const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	assert.equal(result.isError, false, `${call.name} call ${call.id} failed:\n${text}`);
	return text;
}

interface Edit extends JsonObject {
	oldText: string;
	newText: string;
}

/**
 * The `edit` replacements that turn `before` into `after`: one per changed hunk of a line diff, all widened by the
 * same number of context lines until every `oldText` is unique, with hunks whose context meets merged.
 */
function lineEdits(path: string, before: string, after: string): Edit[] {
	const a = lines(before);
	const b = lines(after);
	const hunks = diffHunks(a, b);
	assert.ok(hunks.length > 0, `${path} does not change`);
	for (let context = 0; ; context++) {
		const merged: Hunk[] = [];
		for (const hunk of hunks) {
			const top = Math.min(context, hunk.a0);
			const bottom = Math.min(context, a.length - hunk.a1);
			const wide = { a0: hunk.a0 - top, a1: hunk.a1 + bottom, b0: hunk.b0 - top, b1: hunk.b1 + bottom };
			const last = merged.at(-1);
			if (last && wide.a0 <= last.a1) merged[merged.length - 1] = { a0: last.a0, a1: wide.a1, b0: last.b0, b1: wide.b1 };
			else merged.push(wide);
		}
		const edits = merged.map((hunk) => ({ oldText: a.slice(hunk.a0, hunk.a1).join(""), newText: b.slice(hunk.b0, hunk.b1).join("") }));
		if (edits.every((edit) => edit.oldText !== "" && before.indexOf(edit.oldText) === before.lastIndexOf(edit.oldText))) return edits;
		assert.ok(context <= a.length, `no unique edits for ${path}`);
	}
}

interface Hunk {
	a0: number;
	a1: number;
	b0: number;
	b1: number;
}

/** Changed line ranges `[a0, a1)` of `a` replaced by `[b0, b1)` of `b`, from a longest-common-subsequence table. */
function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] {
	const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
		}
	}
	const hunks: Hunk[] = [];
	let open: Hunk | undefined;
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			open = undefined;
			i++;
			j++;
			continue;
		}
		if (!open) hunks.push((open = { a0: i, a1: i, b0: j, b1: j }));
		if (j < b.length && (i === a.length || common[i]![j + 1]! >= common[i + 1]![j]!)) open.b1 = ++j;
		else open.a1 = ++i;
	}
	return hunks;
}

/** Lines with their newline kept, so joining them gives the text back. */
function lines(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function longestLine(candidates: readonly string[]): string {
	return candidates.map((line) => line.trim()).reduce((longest, line) => (line.length > longest.length ? line : longest), "");
}

/** Packs commands into as few bash calls as fit under {@link COMMAND_LIMIT}, one call per batch. */
function bashBatches(call: Call, commands: readonly string[]): ToolCall[][] {
	const scripts: string[] = [];
	for (const command of commands) {
		assert.ok(command.length + 8 <= COMMAND_LIMIT, `a single command is ${command.length} characters`);
		const last = scripts.at(-1);
		if (last !== undefined && last.length + 1 + command.length <= COMMAND_LIMIT) scripts[scripts.length - 1] = `${last}\n${command}`;
		else scripts.push(`set -e\n${command}`);
	}
	return scripts.map((command) => [call("bash", { command })]);
}

/** `tool <name> -` with its JSON arguments on stdin. */
function toolCommand(name: string, args: JsonObject): string {
	return `base64 -d <<'${DELIMITER}' | tool ${name} -\n${base64(JSON.stringify(args))}\n${DELIMITER}`;
}

/** Base64 in 76-character lines, as `base64` prints it. */
function base64(data: string | Uint8Array): string {
	return Buffer.from(data).toString("base64").replace(/.{76}/g, "$&\n").trimEnd();
}

/** How a `tool edit` command carries its edits. */
type EditForm = (path: string, edits: readonly Edit[]) => string;

/** `tool edit -` with the JSON arguments on stdin. */
const jsonEdit: EditForm = (path, edits) => toolCommand("edit", { path, edits: [...edits] });

const MARKERS = ["<<<<<<< SEARCH", "=======", ">>>>>>> REPLACE", DELIMITER];

/**
 * One search/replace block per edit. Each text goes in whole, so an `oldText` that ends in a newline gets an empty
 * last line.
 */
function searchReplaceBlocks(path: string, edits: readonly Edit[]): string {
	const blocks = edits.map(({ oldText, newText }) => {
		const marker = `${oldText}\n${newText}`.split("\n").find((line) => MARKERS.includes(line.trimEnd()));
		assert.equal(marker, undefined, `${path}: an edit has a line that reads as a marker`);
		return `<<<<<<< SEARCH\n${oldText}\n=======\n${newText}\n>>>>>>> REPLACE`;
	});
	return blocks.join("\n");
}

/**
 * `tool edit <path>` with the blocks in a quoted heredoc as a model writes it. The Shellmode arms run bash from a script
 * file on Windows, so backslashes and long commands arrive intact without base64.
 */
const blockEdit: EditForm = (path, edits) => `tool edit ${shellPath(path)} <<'${DELIMITER}'\n${searchReplaceBlocks(path, edits)}\n${DELIMITER}`;

/** `tool edit <path>` with the blocks in a PowerShell here-string. */
const hereStringEdit: EditForm = (path, edits) => hereString(`tool edit ${shellPath(path)}`, searchReplaceBlocks(path, edits));

/** `text` in a single-quoted here-string piped to `command`, which reads it with a newline after its last line. */
function hereString(command: string, text: string): string {
	assert.doesNotMatch(text, /^'@/m, `a line of the text for ${command} would end the here-string`);
	return `@'\n${text}\n'@ | ${command}`;
}

/** `tool write <path>` from a here-string when the content survives one, otherwise `tool write -` with JSON. */
function powershellWrite({ path, after }: FileChange): string {
	const verbatim = after.endsWith("\n") && !after.includes("\r") && !/^'@/m.test(after);
	return verbatim ? hereString(`tool write ${shellPath(path)}`, after.slice(0, -1)) : hereString("tool write -", JSON.stringify({ path, content: after }));
}

/** A command's length on the Windows command line: a double quote, and a backslash that may precede one, count twice. */
function quotedLength(command: string): number {
	return command.length + (command.match(/["\\]/g)?.length ?? 0);
}

/** Room for the line that stops a powershell call when the command fails. */
const powershellFits = (command: string) => quotedLength(command) <= POWERSHELL_LIMIT - 100;

/** Packs commands into as few powershell calls as fit under {@link POWERSHELL_LIMIT}. A failing command stops its call. */
function powershellBatches(call: Call, commands: readonly string[]): ToolCall[][] {
	const scripts: string[] = [];
	for (const command of commands.map((command) => `${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`)) {
		assert.ok(quotedLength(command) <= POWERSHELL_LIMIT, `a single command is ${quotedLength(command)} characters quoted`);
		const last = scripts.at(-1);
		if (last !== undefined && quotedLength(last) + 1 + quotedLength(command) <= POWERSHELL_LIMIT) scripts[scripts.length - 1] = `${last}\n${command}`;
		else scripts.push(command);
	}
	return scripts.map((command) => [call("powershell", { command })]);
}

/** `tool edit` commands for one file, as many hunks per command as fit. */
function toolEditCommands(change: FileChange, before: string, form: EditForm, fits = (command: string) => command.length <= COMMAND_LIMIT - 8): string[] {
	const commands: string[] = [];
	let edits: Edit[] = [];
	for (const edit of lineEdits(change.path, before, change.after)) {
		if (edits.length > 0 && !fits(form(change.path, [...edits, edit]))) {
			commands.push(form(change.path, edits));
			edits = [];
		}
		edits.push(edit);
	}
	commands.push(form(change.path, edits));
	return commands;
}

/** Writes the file's exact bytes with heredocs, in chunks that each fit one bash call: `>` first, then `>>`. */
function heredocWrites(change: FileChange): string[] {
	const path = shellPath(change.path);
	const bytes = Buffer.from(change.after);
	const dir = posix.dirname(change.path);
	const commands = [`${dir === "." ? "" : `mkdir -p ${shellPath(dir)} && `}: > ${path}`];
	for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
		commands.push(`base64 -d >> ${path} <<'${DELIMITER}'\n${base64(bytes.subarray(start, start + CHUNK_BYTES))}\n${DELIMITER}`);
	}
	return commands;
}

function shellPath(path: string): string {
	assert.match(path, /^[\w./-]+$/, `path needs quoting: ${path}`);
	return path;
}
