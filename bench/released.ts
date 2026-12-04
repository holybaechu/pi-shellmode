// Shellmode as an earlier commit has it, for arms that compare a release with this checkout. The commit's `src` and
// `bin` come from git into `.released/<commit>` (gitignored) at the repo's root, so their imports resolve to this
// checkout's node_modules. Not under bench/: the shell gets the `bin` dir on its PATH, where the model can see it.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { telltale } from "./workspace.ts";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const RELEASED = join(REPO, ".released");

/** Shellmode with its defaults, from `commit`. */
export function releasedShellmode(commit: string): ExtensionFactory {
	return async (pi) => {
		const dir = await extracted(commit);
		const { createShellmodeExtension } = (await import(pathToFileURL(join(dir, "src", "index.ts")).href)) as typeof import("../src/index.ts");
		await createShellmodeExtension()(pi);
	};
}

const extractions = new Map<string, Promise<string>>();

/** The commit's dir, written once per process. */
function extracted(commit: string): Promise<string> {
	let extraction = extractions.get(commit);
	if (!extraction) extractions.set(commit, (extraction = extract(commit)));
	return extraction;
}

/**
 * Writes the commit's `src` and `bin` to `released/<commit>`, unless a run already has. The files go to a staging dir
 * that is renamed into place, so a crashed run leaves no half-written dir behind.
 */
async function extract(commit: string): Promise<string> {
	const dir = join(RELEASED, commit);
	const word = telltale(dir);
	if (word) throw new Error(`the model's PATH would name the harness ("${word}") through ${dir}`);
	if (existsSync(dir)) return dir;
	const staging = `${dir}.${process.pid}`;
	await rm(staging, { recursive: true, force: true });
	const git = (...args: string[]) => execFileSync("git", args, { cwd: REPO, maxBuffer: 64 * 1024 * 1024 });
	for (const entry of git("ls-tree", "-r", "-z", commit, "--", "src", "bin").toString("utf8").split("\0").filter(Boolean)) {
		const [meta = "", path = ""] = entry.split("\t");
		const file = join(staging, path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, git("show", `${commit}:${path}`));
		// The sh shim runs only when it is executable. Windows has no such bit.
		if (meta.startsWith("100755")) await chmod(file, 0o755);
	}
	try {
		await rename(staging, dir);
	} catch (error) {
		// Another process renamed its copy into place first.
		await rm(staging, { recursive: true, force: true });
		if (!existsSync(dir)) throw error;
	}
	return dir;
}
