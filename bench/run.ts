// Runs the tasks under each arm with one model and records tokens, cost and grader success per run.
// Usage: node bench/run.ts --model provider/id [--arms a,b] [--tasks x,y] [--reps N] [--concurrency K] [--thinking level]
//        node bench/run.ts --dry-run [--reps N]   (Pi's faux provider applies each reference solution through each arm)
//        Either form takes --catalog core|full: the five service tools alone, or with the catalog's 35 other tools.
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Api, fauxProvider, type Model } from "@earendil-works/pi-ai";
import { getAgentDir, ModelRuntime, VERSION } from "@earendil-works/pi-coding-agent";
import { type Arm, ARM_NAMES, ARMS, parseArmNames } from "./arms.ts";
import { type Catalog, CATALOGS, parseCatalog } from "./catalog.ts";
import { dryRunScript, type FailingJob, type Thread } from "./faux.ts";
import { type IssueUpdate, trackerIssues } from "./issues.ts";
import type { RunRecord } from "./record.ts";
import { createServices, removeServices, type Services } from "./services.ts";
import { runSession, THINKING_LEVELS, type ThinkingLevel } from "./session.ts";
import { type FileChange, loadTask, parseTaskIds, referenceUpdates, solutionChanges, type Task } from "./tasks.ts";
import { blockPackageRegistry, captureDiff, createWorkspace, grade, removeWorkspace, scrubEnvironment } from "./workspace.ts";

const USAGE = `Usage: node bench/run.ts --model provider/id [options]
       node bench/run.ts --dry-run [options]

  --model provider/id   Model to run, as Pi names it (auth: ~/.pi/agent/auth.json or the provider's API key env var)
  --thinking level      ${THINKING_LEVELS.join(" | ")} (default: Pi's default for the model)
  --arms a,b            Arms to run (default: all): ${Object.keys(ARMS).join(", ")}
  --tasks x,y           Tasks to run (default: all)
  --catalog C           ${CATALOGS.join(" | ")}: the five service tools alone, or with 35 more integration tools (default core)
  --reps N              Repetitions of every task x arm (default 1)
  --concurrency K       Runs at a time (default 1)
  --timeout-min M       Wall-clock limit per run (default 15)
  --max-turns T         Assistant turns per run (default 80)
  --out dir             Results dir (default: bench/results/<timestamp>)
  --resume              With --out: keep that dir's finished runs and run only the missing ones and those that errored
  --dry-run            Use Pi's faux provider, which applies each task's reference solution through the arm's tools`;

/** A bad flag or value: reported with the usage text. */
class UsageError extends Error {}
/** A missing model or missing credentials: reported without a stack. */
class SetupError extends Error {}

interface RunSpec {
	readonly id: string;
	readonly task: Task;
	readonly changes: readonly FileChange[];
	readonly updates: readonly IssueUpdate[];
	readonly arm: Arm;
	readonly rep: number;
}

interface ModelSource {
	readonly label: string;
	forRun(spec: RunSpec, services: Services): Promise<{ modelRuntime: ModelRuntime; model: Model<Api> }>;
}

const { values } = parseArgs({
	options: {
		model: { type: "string" },
		thinking: { type: "string" },
		arms: { type: "string" },
		tasks: { type: "string" },
		catalog: { type: "string", default: "core" },
		reps: { type: "string", default: "1" },
		concurrency: { type: "string", default: "1" },
		"timeout-min": { type: "string", default: "15" },
		"max-turns": { type: "string", default: "80" },
		out: { type: "string" },
		resume: { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
		help: { type: "boolean", short: "h", default: false },
	},
});

if (values.help) {
	console.log(USAGE);
	process.exit(0);
}

try {
	await main();
} catch (error) {
	if (error instanceof UsageError) console.error(`error: ${error.message}\n\n${USAGE}`);
	else if (error instanceof SetupError) console.error(`error: ${error.message}`);
	else console.error(error);
	process.exitCode = 2;
}

async function main(): Promise<void> {
	const arms = usage(() => parseArmNames(values.arms)).map((name) => ARMS[name]);
	const tasks = await Promise.all(usage(() => parseTaskIds(values.tasks)).map(loadTask));
	const catalog = usage(() => parseCatalog(values.catalog ?? "core"));
	const reps = positiveInt(values.reps, "--reps");
	const concurrency = positiveInt(values.concurrency, "--concurrency");
	const limits = { timeoutMs: positiveInt(values["timeout-min"], "--timeout-min") * 60_000, maxTurns: positiveInt(values["max-turns"], "--max-turns") };
	const thinkingLevel = parseThinking(values.thinking);
	if (values["dry-run"] === (values.model !== undefined)) throw new UsageError("pass exactly one of --model and --dry-run");
	if (values.resume && values.out === undefined) throw new UsageError("--resume needs --out <results dir>");

	// The model source reads its credential before the scrub removes it from the environment the shells inherit.
	const source = values["dry-run"] ? fauxSource() : await modelSource(values.model ?? "");
	const scrubbed = scrubEnvironment();
	if (scrubbed.length > 0) console.log(`Hidden from the model's shells: ${scrubbed.join(", ")}`);
	blockPackageRegistry();
	const specs = interleave(
		await Promise.all(tasks.map(async (task) => ({ task, changes: await solutionChanges(task), updates: await referenceUpdates(task) }))),
		arms,
		reps,
	);

	const outDir = values.out ?? join(fileURLToPath(new URL("results", import.meta.url)), new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
	if (!values.resume) await createFreshDir(outDir);
	await mkdir(join(outDir, "sessions"), { recursive: true });
	await mkdir(join(outDir, "diffs"), { recursive: true });
	const finished = values.resume ? await keepFinishedRuns(join(outDir, "runs.jsonl")) : new Set<string>();
	const pending = specs.filter((spec) => !finished.has(runKey(spec.task.id, spec.arm.name, spec.rep)));
	await writeFile(
		join(outDir, values.resume ? `config.resume-${Date.now()}.json` : "config.json"),
		`${JSON.stringify(
			{
				startedAt: new Date().toISOString(),
				model: source.label,
				thinking: thinkingLevel ?? "default",
				dryRun: values["dry-run"],
				arms: arms.map((arm) => arm.name),
				tasks: tasks.map((task) => task.id),
				catalog,
				reps,
				concurrency,
				limits,
				pi: VERSION,
				node: process.version,
				snapshot: "npm/node-semver v7.7.3 (a25789b09b1192fa8414c35f2cd679ae2e1d5192)",
			},
			null,
			2,
		)}\n`,
	);
	console.log(`${specs.length} runs (${tasks.length} tasks x ${reps} reps x ${arms.length} arms), model ${source.label}, catalog ${catalog}, results in ${outDir}`);
	if (values.resume) console.log(`Resuming: ${finished.size} finished runs kept, ${pending.length} to run`);

	let done = 0;
	let solved = 0;
	let writes = Promise.resolve();
	const queue = [...pending];
	const worker = async () => {
		for (let spec = queue.shift(); spec; spec = queue.shift()) {
			const record = await runOne(spec, catalog, source, thinkingLevel, limits, outDir);
			writes = writes.then(() => appendFile(join(outDir, "runs.jsonl"), `${JSON.stringify(record)}\n`));
			await writes;
			done++;
			if (record.success) solved++;
			console.log(progressLine(record, done, pending.length));
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));

	console.log(`\n${solved}/${pending.length} runs solved. Report: node bench/report.ts ${relative(process.cwd(), outDir) || "."}`);
	if (values["dry-run"] && solved !== pending.length) process.exitCode = 1;
}

function runKey(task: string, arm: string, rep: number): string {
	return `${task}|${arm}|${rep}`;
}

/**
 * Creates the results dir and fails if it exists. Two runs started in the same second get the same default name, and
 * sharing it would mix their runs.jsonl and overwrite each other's transcripts.
 */
async function createFreshDir(dir: string): Promise<void> {
	await mkdir(join(dir, ".."), { recursive: true });
	await mkdir(dir).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "EEXIST") throw error;
		throw new UsageError(`${dir} already exists: pass --resume to continue it, or choose another --out`);
	});
}

/**
 * Keeps the runs that finished without an infrastructure error (a wrong answer or a hit limit is a result, a dropped
 * connection is not), rewrites the file to just those, and returns their keys so a resumed run skips them.
 */
async function keepFinishedRuns(file: string): Promise<Set<string>> {
	const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return "";
		throw error;
	});
	const kept = text
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as RunRecord)
		.filter((record) => record.error === null);
	await writeFile(file, kept.map((record) => `${JSON.stringify(record)}\n`).join(""));
	return new Set(kept.map((record) => runKey(record.task, record.arm, record.rep)));
}

async function runOne(
	spec: RunSpec,
	catalog: Catalog,
	source: ModelSource,
	thinkingLevel: ThinkingLevel | undefined,
	limits: { timeoutMs: number; maxTurns: number },
	outDir: string,
): Promise<RunRecord> {
	const startedAt = new Date();
	const services = await createServices(spec.task, catalog);
	const workspace = await createWorkspace(spec.task).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
	if (workspace instanceof Error) {
		// One run's setup failed, so only that run errs, and --resume runs it again.
		await removeServices(services);
		return setupErrorRecord(spec, source.label, thinkingLevel, startedAt, `${spec.id}: work dir setup failed: ${workspace.message}`);
	}
	try {
		const { modelRuntime, model } = await source.forRun(spec, services);
		const outcome = await runSession({
			arm: spec.arm,
			services,
			cwd: workspace.root,
			prompt: spec.task.prompt,
			modelRuntime,
			model,
			thinkingLevel,
			sessionDir: join(outDir, "sessions"),
			limits,
		}).catch((error: unknown) => {
			throw new Error(`${spec.id}: ${error instanceof Error ? error.message : String(error)}`);
		});
		const wallMs = Date.now() - startedAt.getTime();

		const diffFile = posix.join("diffs", `${spec.id}.patch`);
		await writeFile(join(outDir, diffFile), await captureDiff(workspace));
		let sessionFile: string | null = null;
		if (outcome.sessionFile) {
			sessionFile = posix.join("sessions", `${spec.id}.jsonl`);
			await rename(outcome.sessionFile, join(outDir, sessionFile));
		}
		const graded = await grade(workspace, spec.task, services.dir);

		return {
			id: spec.id,
			arm: spec.arm.name,
			task: spec.task.id,
			rep: spec.rep,
			model: source.label,
			thinkingLevel: outcome.thinkingLevel,
			success: graded.passed && outcome.abort === null,
			graderPassed: graded.passed,
			graderTail: graded.output.slice(-2000),
			abort: outcome.abort,
			error: outcome.error,
			tokens: outcome.tokens,
			cost: outcome.cost,
			turns: outcome.turns,
			toolCalls: outcome.toolCalls,
			nestedCalls: outcome.nestedCalls,
			wallMs,
			startedAt: startedAt.toISOString(),
			sessionFile,
			diffFile,
		};
	} finally {
		await removeWorkspace(workspace);
		await removeServices(services);
	}
}

/** A run that never started a session: no tokens, no diff, and `error` set. */
function setupErrorRecord(spec: RunSpec, model: string, thinkingLevel: ThinkingLevel | undefined, startedAt: Date, error: string): RunRecord {
	return {
		id: spec.id,
		arm: spec.arm.name,
		task: spec.task.id,
		rep: spec.rep,
		model,
		thinkingLevel: thinkingLevel ?? "default",
		success: false,
		graderPassed: false,
		graderTail: "",
		abort: null,
		error,
		tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		cost: 0,
		turns: 0,
		toolCalls: {},
		nestedCalls: {},
		wallMs: Date.now() - startedAt.getTime(),
		startedAt: startedAt.toISOString(),
		sessionFile: null,
		diffFile: null,
	};
}

/** task x rep x arm. The arm order rotates per task and rep, so no arm always runs first or last. */
function interleave(tasks: readonly Pick<RunSpec, "task" | "changes" | "updates">[], arms: readonly Arm[], reps: number): RunSpec[] {
	const specs: RunSpec[] = [];
	let slot = 0;
	for (const { task, changes, updates } of tasks) {
		for (let rep = 1; rep <= reps; rep++, slot++) {
			for (let i = 0; i < arms.length; i++) {
				const arm = arms[(i + slot) % arms.length]!;
				specs.push({ id: `${task.id}.${arm.name}.r${rep}`, task, changes, updates, arm, rep });
			}
		}
	}
	return specs;
}

/** Model and auth from Pi's usual places: ~/.pi/agent/auth.json and models.json, and provider API key env vars. */
async function modelSource(spec: string): Promise<ModelSource> {
	const slash = spec.indexOf("/");
	if (slash <= 0 || slash === spec.length - 1) throw new UsageError(`--model must be provider/id, got "${spec}"`);
	const provider = spec.slice(0, slash);
	const id = spec.slice(slash + 1);
	const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false, signal: AbortSignal.timeout(15_000) });
	const model = modelRuntime.getModel(provider, id);
	if (!model) {
		const known = modelRuntime.getModels(provider).map((candidate) => candidate.id);
		throw new SetupError(
			known.length === 0
				? `unknown provider "${provider}"`
				: `unknown model "${id}" for ${provider}. Known: ${known.slice(0, 30).join(", ")}${known.length > 30 ? ", ..." : ""}`,
		);
	}
	const auth = await modelRuntime.getAuth(model).catch((error: unknown) => {
		throw new SetupError(`${provider} credentials failed: ${error instanceof Error ? error.message : String(error)}. Run pi and /login again.`);
	});
	if (!auth) {
		throw new SetupError(
			`no credentials for ${provider}. Run pi and /login (stored in ${join(getAgentDir(), "auth.json")}), or set the provider's API key environment variable.`,
		);
	}
	// A credential from an env var moves into Pi's memory, so the scrub can drop the variable from the shells' env.
	const fromEnv = auth.source ? process.env[auth.source] : undefined;
	if (fromEnv) await modelRuntime.setRuntimeApiKey(provider, fromEnv);
	return { label: spec, forRun: async () => ({ modelRuntime, model }) };
}

/** A fresh faux provider per run, scripted to apply the task's reference solution through the arm's tools. */
function fauxSource(): ModelSource {
	return {
		label: "faux (dry run)",
		async forRun(spec, services) {
			const faux = fauxProvider();
			const authDir = await mkdtemp(tmpdir() + sep);
			const modelRuntime = await ModelRuntime.create({
				authPath: join(authDir, "auth.json"),
				modelsPath: null,
				allowModelNetwork: false,
				refreshOnCreate: false,
			});
			await rm(authDir, { recursive: true, force: true });
			modelRuntime.registerNativeProvider(faux.provider);
			faux.setResponses(
				dryRunScript(spec.arm, {
					services: services.tools,
					changes: spec.changes,
					updates: spec.updates,
					failingJob: failingJob(services),
					testCommand: await testCommand(spec.task),
					thread: longThread(spec.task, spec.updates),
					queueLabels: queueLabels(spec.task, spec.updates),
				}),
			);
			return { modelRuntime, model: faux.getModel() };
		},
	};
}

/** The first failing job of main's newest run, when that run failed. */
function failingJob(services: Services): FailingJob | undefined {
	const run = services.runs.find((candidate) => candidate.branch === "main");
	const job = run?.status === "failure" ? run.jobs.find((candidate) => candidate.status === "failure") : undefined;
	return run && job ? { runId: run.id, job: job.name, lines: services.log(run, job.name).length } : undefined;
}

/** `npm test` when the task's overlay gives the project a test script. */
async function testCommand(task: Task): Promise<string | undefined> {
	const manifest = task.overlayDir && join(task.overlayDir, "package.json");
	if (!manifest || !existsSync(manifest)) return undefined;
	const { scripts } = JSON.parse(await readFile(manifest, "utf8")) as { scripts?: { test?: string } };
	return scripts?.test ? "npm test" : undefined;
}

/** The labels every issue the reference updates has when the task starts, such as `needs-triage` for a triage queue. */
function queueLabels(task: Task, updates: readonly IssueUpdate[]): string[] {
	const issues = trackerIssues(task.id);
	const [first = [], ...rest] = updates.map((update) => issues.find((issue) => issue.number === update.number)?.labels ?? []);
	return first.filter((label) => rest.every((labels) => labels.includes(label)));
}

/**
 * The task's long issue thread, one with more than a hundred comments, if its tracker has one, with the issues the
 * reference updates close as its duplicates.
 */
function longThread(task: Task, updates: readonly IssueUpdate[]): Thread | undefined {
	const issue = trackerIssues(task.id).find((candidate) => candidate.comments.length > 100);
	if (!issue) return undefined;
	return { number: issue.number, mentions: updates.filter((update) => update.duplicate_of === issue.number).map((update) => update.number) };
}

function progressLine(record: RunRecord, done: number, total: number): string {
	const armWidth = Math.max(...ARM_NAMES.map((name) => name.length));
	const status = record.success ? "PASS" : record.abort ? record.abort.toUpperCase() : record.error ? "ERROR" : "FAIL";
	const tokens = `${(record.tokens.total / 1000).toFixed(1)}k tok`;
	const detail = record.error ? `  ${record.error.split("\n", 1)[0]?.slice(0, 160)}` : "";
	return `[${String(done).padStart(String(total).length)}/${total}] ${record.task.padEnd(20)} ${record.arm.padEnd(armWidth)} r${record.rep}  ${status.padEnd(9)} ${tokens.padStart(10)}  $${record.cost.toFixed(4)}  ${record.turns} turns  ${Math.round(record.wallMs / 1000)}s${detail}`;
}

function positiveInt(value: string | undefined, flag: string): number {
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1) throw new UsageError(`${flag} must be a positive integer, got "${value}"`);
	return parsed;
}

function parseThinking(value: string | undefined): ThinkingLevel | undefined {
	if (value === undefined) return undefined;
	const level = THINKING_LEVELS.find((candidate) => candidate === value);
	if (!level) throw new UsageError(`--thinking must be one of ${THINKING_LEVELS.join(", ")}`);
	return level;
}

function usage<T>(parse: () => T): T {
	try {
		return parse();
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error));
	}
}
