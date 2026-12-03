// Blind work dirs: a fresh copy of the snapshot at <tmpdir>/<random>/semver, a one-commit git repo, nothing else.
// A task's overlay is part of that one commit, so neither `git log` nor `git diff` shows what it planted.
import { spawn } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { listFiles, PROJECT_NAME, SHARED_GRADER_DIR, SNAPSHOT_DIR, type Task } from "./tasks.ts";

export interface Workspace {
	/** The random parent dir, removed afterwards. */
	readonly parent: string;
	/** The project checkout the model works in. */
	readonly root: string;
	readonly baseCommit: string;
}

export interface Grade {
	readonly passed: boolean;
	readonly output: string;
}

/** Where graders go after the run, one level below the root like the upstream `test/` dir. */
const GRADER_DIR = ".grader";
const GRADER_TIMEOUT_MS = 120_000;

/** Words that would tell the model it is being measured. */
const TELLTALE = /bench|\beval|grader|harness|\bscor(e|ing)\b|judge|rubric|candidate|arena|experiment/i;

/** The first word in `text` that would tell the model it is being measured, if any. */
export function telltale(text: string): string | undefined {
	return TELLTALE.exec(text)?.[0];
}

/** Credentials never reach the model's shells. The model's own credential is handed to Pi in memory first. */
const SECRET = /api_?key|token|secret|password|credential/i;

/**
 * The shells the model drives inherit this process's environment, so variables that point at this harness go
 * before any session starts: everything `npm run` adds (npm_lifecycle_event=bench, INIT_CWD, ...) and any
 * variable whose name or value has a telltale word, such as an orchestrator's thread id. Returns the removed names.
 */
export function scrubEnvironment(): string[] {
	const removed: string[] = [];
	for (const [key, value = ""] of Object.entries(process.env)) {
		if (key.toUpperCase() === "PATH") {
			if (TELLTALE.test(value)) throw new Error(`PATH has an entry the model would see that names the harness: ${value}`);
		} else if (/^npm_/i.test(key) || key.toUpperCase() === "INIT_CWD" || SECRET.test(key) || TELLTALE.test(key) || TELLTALE.test(value)) {
			delete process.env[key];
			removed.push(key);
		}
	}
	return removed;
}

/**
 * The snapshot is a published package, so the registry holds an answer key: a model that diffs its checkout against
 * `npm pack semver@7.7.3` reads a planted bug straight out, which no real project offers. The shells get a registry
 * that refuses connections, so npm, npx and pnpm fail in under a second. The cache does not help them, because its
 * entries are keyed by the real registry's URL. Run after `scrubEnvironment`, which removes `npm_*` variables.
 */
export function blockPackageRegistry(): void {
	process.env.npm_config_registry = "http://127.0.0.1:9/";
	process.env.npm_config_fetch_retries = "0";
}

/** Throws when a step fails, such as a `git commit` whose signing is denied, and leaves nothing behind. */
export async function createWorkspace(task: Task): Promise<Workspace> {
	const parent = await mkdtemp(tmpdir() + sep);
	const root = join(parent, PROJECT_NAME);
	try {
		await cp(SNAPSHOT_DIR, root, { recursive: true });
		if (task.overlayDir) await cp(task.overlayDir, root, { recursive: true });
		await git(root, "init", "-q");
		await git(root, "config", "core.autocrlf", "false");
		await git(root, "add", "-A");
		// Unsigned, so this throwaway commit does not depend on the machine's signing setup, such as a locked 1Password agent.
		await git(root, "-c", "user.name=Developer", "-c", "user.email=dev@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Initial commit");
		return { parent, root, baseCommit: (await git(root, "rev-parse", "HEAD")).trim() };
	} catch (error) {
		await removeWorkspace({ parent });
		throw error;
	}
}

/** Everything that changed since the base commit, untracked files and the model's own commits included. */
export async function captureDiff(workspace: Workspace): Promise<string> {
	// A file git cannot index must not lose the rest of the diff or the run: on Windows a mistyped shell redirect can
	// leave a name ending in a space, which git cannot open. What git skipped is noted above the first diff.
	const added = await exec("git", ["add", "-A", "--ignore-errors"], { cwd: workspace.root, timeoutMs: 60_000 });
	const diff = await git(workspace.root, "diff", "--cached", "--binary", workspace.baseCommit);
	if (added.code === 0) return diff;
	const skipped = added.output.trim().split("\n").map((line) => `# ${line}`).join("\n");
	return `# git add skipped files it could not index:\n${skipped}\n${diff}`;
}

/** Copies the reference solution over the checkout. Only `verify-graders.ts` does this. */
export async function applySolution(workspace: Workspace, task: Task): Promise<void> {
	if (task.solutionDir) await cp(task.solutionDir, workspace.root, { recursive: true });
}

/**
 * Copies the shared and task graders in, with the services' final state at `.grader/state`, and runs them with
 * `node --test`. Pass means every test passed.
 */
export async function grade(workspace: Workspace, task: Task, servicesDir: string): Promise<Grade> {
	const dir = join(workspace.root, GRADER_DIR);
	await cp(SHARED_GRADER_DIR, dir, { recursive: true });
	if (task.graderDir) await cp(task.graderDir, dir, { recursive: true });
	await cp(servicesDir, join(dir, "state"), { recursive: true });
	const files = (await listFiles(dir)).filter((file) => file.endsWith(".test.cjs")).map((file) => join(GRADER_DIR, file));
	const result = await exec(process.execPath, ["--test", ...files], { cwd: workspace.root, timeoutMs: GRADER_TIMEOUT_MS });
	return { passed: result.code === 0, output: result.output };
}

export async function removeWorkspace(workspace: Pick<Workspace, "parent">): Promise<void> {
	// A shell job the model left running can hold a file open for a moment on Windows.
	await rm(workspace.parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

async function git(cwd: string, ...args: string[]): Promise<string> {
	const result = await exec("git", args, { cwd, timeoutMs: 60_000 });
	if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}:\n${result.output}`);
	return result.stdout;
}

interface ExecResult {
	readonly code: number | null;
	readonly stdout: string;
	/** stdout and stderr interleaved as they arrived. */
	readonly output: string;
}

function exec(command: string, args: readonly string[], options: { cwd: string; timeoutMs: number }): Promise<ExecResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		let stdout = "";
		let output = "";
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk;
			output += chunk;
		});
		child.stderr.on("data", (chunk: Buffer) => {
			output += chunk;
		});
		const timer = setTimeout(() => {
			output += `\n[killed after ${options.timeoutMs}ms]`;
			child.kill();
		}, options.timeoutMs);
		child.on("error", reject);
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, output });
		});
	});
}
