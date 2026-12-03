// The tasks: issue-style prompts against one vendored snapshot, each with a hidden grader and a reference solution.
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { IssueUpdate } from "./issues.ts";

const BENCH_DIR = fileURLToPath(new URL(".", import.meta.url));

/** npm/node-semver v7.7.3, trimmed. Provenance in snapshot/SOURCE.md. */
export const SNAPSHOT_DIR = join(BENCH_DIR, "snapshot", "semver");
/** The work dir is named after the project, as a real checkout would be. */
export const PROJECT_NAME = "semver";
/** Regression tests every task's grader includes, with their fixtures. */
export const SHARED_GRADER_DIR = join(BENCH_DIR, "graders");

export const TASK_IDS = [
	"inc-dotted-preid",
	"truncate",
	"require-extensions",
	"xrange-segments",
	"ci-red",
	"issue-triage",
	"failing-tests",
	"options-param",
	"issue-thread",
	"calver-coerce",
	"empty-alternative",
	"release-sweep",
	"cli-inc-null",
] as const;
export type TaskId = (typeof TASK_IDS)[number];

/**
 * Tasks kept out of tool-setup design: no change to an arm, Shellmode or the services was made against them, so they
 * judge such changes on work the changes were not fitted to. Reports list them apart.
 */
export const HELD_OUT_TASK_IDS: readonly TaskId[] = [
	"failing-tests",
	"options-param",
	"issue-thread",
	"calver-coerce",
	"empty-alternative",
	"release-sweep",
	"cli-inc-null",
];

export interface Task {
	readonly id: TaskId;
	/** Sent to the model as the only user message. */
	readonly prompt: string;
	/** node:test files copied into the work dir after the run, next to the shared regression tests. */
	readonly graderDir: string | undefined;
	/** Files copied over the snapshot before the initial commit, so the model gets them as part of the project. */
	readonly overlayDir: string | undefined;
	/** Files of the reference solution, at their paths in the project. Never copied into a model's work dir. */
	readonly solutionDir: string | undefined;
	/** The reference solution's issue tracker updates (`updates.json`), for tasks solved in the tracker. */
	readonly updatesFile: string | undefined;
}

/** One file the reference solution writes. `before` is undefined for a new file. */
export interface FileChange {
	readonly path: string;
	readonly before: string | undefined;
	readonly after: string;
}

export async function loadTask(id: TaskId): Promise<Task> {
	const dir = join(BENCH_DIR, "tasks", id);
	const optional = (name: string) => (existsSync(join(dir, name)) ? join(dir, name) : undefined);
	return {
		id,
		prompt: (await readFile(join(dir, "prompt.md"), "utf8")).trim(),
		graderDir: optional("grader"),
		overlayDir: optional("overlay"),
		solutionDir: optional("solution"),
		updatesFile: optional("updates.json"),
	};
}

/** The reference solution's file changes, against the project as the model gets it (snapshot plus overlay). */
export async function solutionChanges(task: Task): Promise<FileChange[]> {
	const { solutionDir } = task;
	if (!solutionDir) return [];
	const original = (path: string) =>
		readFile(join(task.overlayDir ?? SNAPSHOT_DIR, path), "utf8").catch(() => readFile(join(SNAPSHOT_DIR, path), "utf8").catch(() => undefined));
	return Promise.all(
		(await listFiles(solutionDir)).map(async (path) => ({
			path,
			before: await original(path),
			after: await readFile(join(solutionDir, path), "utf8"),
		})),
	);
}

export async function referenceUpdates(task: Task): Promise<IssueUpdate[]> {
	return task.updatesFile ? (JSON.parse(await readFile(task.updatesFile, "utf8")) as IssueUpdate[]) : [];
}

/** Files under `dir`, as sorted `/`-separated paths relative to it. */
export async function listFiles(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile())
		.map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
		.sort();
}

export function parseTaskIds(value: string | undefined): TaskId[] {
	if (value === undefined) return [...TASK_IDS];
	return value.split(",").map((name) => {
		const id = TASK_IDS.find((candidate) => candidate === name.trim());
		if (!id) throw new Error(`unknown task "${name}". Tasks: ${TASK_IDS.join(", ")}`);
		return id;
	});
}
