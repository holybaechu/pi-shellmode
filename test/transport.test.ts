// Which names each shell already runs as commands, listed by the real shells.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { getEventListeners } from "node:events";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mock, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { bashCommands, linesOf, powershellCommands, type ShellCommands, takeInventory } from "../src/transport.ts";

/** Enough of Pi for the shells' settings: `shellPath` picks the shell bash commands run in. */
function piWith(settings: { shellPath?: string; shellCommandPrefix?: string } = {}): ExtensionAPI {
	return { getSettings: () => settings } as unknown as ExtensionAPI;
}

const inventoryOf = (shells: Record<string, ShellCommands>, pi = piWith(), signal = AbortSignal.timeout(10_000)) => takeInventory(pi, shells, signal);

const DASH = ["/bin/dash", "/usr/bin/dash"].find((path) => existsSync(path));

const SHELLS: Record<string, ShellCommands> = process.platform === "win32" ? { bash: bashCommands, powershell: powershellCommands } : { bash: bashCommands };

/** Runs `body` with a new directory, which `fill` fills, first on PATH. */
async function withPathDir<T>(fill: (dir: string) => Promise<unknown>, body: () => Promise<T>): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), "shellmode-path-"));
	const { PATH } = process.env;
	try {
		await fill(dir);
		process.env.PATH = [dir, PATH].join(delimiter);
		return await body();
	} finally {
		process.env.PATH = PATH;
		await rm(dir, { recursive: true, force: true });
	}
}

test("a directory on PATH is no command", async () => {
	const fill = async (dir: string) => {
		await mkdir(join(dir, "a-directory"));
		await writeFile(join(dir, "a-program"), "#!/bin/sh\n");
		await chmod(join(dir, "a-program"), 0o755);
	};
	await withPathDir(fill, async () => {
		for (const [shell, commands] of Object.entries(SHELLS)) {
			const { has, failures } = await inventoryOf({ [shell]: commands });
			assert.deepEqual(failures, [], shell);
			assert.deepEqual(["a-program", "a-directory"].map(has), [true, false], shell);
		}
	});
});

test("bash lists its builtins, keywords and the programs on PATH", async () => {
	const { has, failures } = await inventoryOf({ bash: bashCommands });
	assert.deepEqual(failures, []);
	assert.deepEqual(["test", "if", "compgen", "node", "no-such-command-here"].map(has), [true, true, true, true, false]);
});

test("a POSIX sh such as dash lists the programs on PATH, and has its builtins and keywords", { skip: !DASH && "no dash here" }, async () => {
	const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellPath: DASH }));
	assert.deepEqual(failures, []);
	assert.deepEqual(["test", "if", "node"].map(has), [true, true, true]);
});

test("bash lists the programs on PATH, an empty directory first, whatever shell options the command prefix sets", async () => {
	await withPathDir(async () => {}, async () => {
		for (const prefix of ["set -f", "shopt -s failglob", "shopt -s nullglob", "set -eu"]) {
			const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellCommandPrefix: prefix }));
			assert.deepEqual(failures, [], prefix);
			assert.equal(has("node"), true, prefix);
		}
	});
});

test("a POSIX sh without compgen lists the programs on PATH when the command prefix sets -e", { skip: !DASH && "no dash here" }, async () => {
	const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellPath: DASH, shellCommandPrefix: "set -e" }));
	assert.deepEqual(failures, []);
	assert.equal(has("node"), true);
});

test("bash lists the programs in Pi's bin dir, whatever else spells PATH", { skip: process.platform === "win32" && "Windows has one Path" }, async () => {
	const agentDir = await mkdtemp(join(tmpdir(), "shellmode-agent-"));
	const env = { ...process.env };
	try {
		await mkdir(join(agentDir, "bin"));
		await writeFile(join(agentDir, "bin", "pi-only-program"), "#!/bin/sh\n");
		await chmod(join(agentDir, "bin", "pi-only-program"), 0o755);
		process.env.PI_CODING_AGENT_DIR = agentDir;
		// An unrelated `Path` before `PATH` in the environment.
		const { PATH } = process.env;
		delete process.env.PATH;
		process.env.Path = "/nowhere";
		process.env.PATH = PATH;
		assert.equal((await inventoryOf({ bash: bashCommands })).has("pi-only-program"), true);
	} finally {
		for (const key of Object.keys(process.env)) delete process.env[key];
		Object.assign(process.env, env);
		await rm(agentDir, { recursive: true, force: true });
	}
});

test("with an empty PATHEXT, a program on PATH is a command without its .exe, as Windows runs it", { skip: process.platform !== "win32" && "Windows runs a program without its extension" }, async () => {
	const { PATHEXT } = process.env;
	process.env.PATHEXT = "";
	try {
		// A copy of the module that loads now, as Pi's process would with this environment.
		const fresh: typeof import("../src/transport.ts") = await import(`../src/transport.ts?pathext=${Date.now()}`);
		const shells = { bash: fresh.bashCommands, powershell: fresh.powershellCommands };
		for (const [shell, commands] of Object.entries(shells)) assert.equal((await fresh.takeInventory(piWith(), { [shell]: commands }, AbortSignal.timeout(10_000))).has("node"), true, shell);
	} finally {
		process.env.PATHEXT = PATHEXT;
	}
});

test("a shell Pi cannot find runs nothing a command could shadow, so its listing does not fail", async () => {
	const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellPath: join(tmpdir(), "no-such-shell") }));
	assert.deepEqual(failures, []);
	assert.equal(has("node"), false);
});

test("a shell that fails to list its commands has its builtins and keywords, and says why", async () => {
	// Node takes `-c` for its syntax check, and the script for a file it cannot find.
	const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellPath: process.execPath }));
	assert.deepEqual(["test", "if", "node"].map(has), [true, true, false]);
	assert.equal(failures.length, 1);
	assert.match(failures[0] ?? "", /^bash: /);
});

test("a bash that fails to list its commands still has each of bash 5's builtins and keywords", async () => {
	// `compgen -bk` in bash 5.2 and 5.3, but for `!`, `.`, `:`, `[`, `[[`, `]]`, `{` and `}`, which no command takes.
	const bash5 = (
		"alias bg bind break builtin caller case cd command compgen complete compopt continue coproc declare dirs disown do done echo elif else " +
		"enable esac eval exec exit export false fc fg fi for function getopts hash help history if in jobs kill let local logout mapfile popd " +
		"printf pushd pwd read readarray readonly return select set shift shopt source suspend test then time times trap true type typeset " +
		"ulimit umask unalias unset until wait while"
	).split(" ");
	const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellPath: process.execPath }));
	assert.equal(failures.length, 1);
	assert.deepEqual(bash5.filter((name) => !has(name)), []);
});

test("a shell that does not answer in time is stopped, and has its builtins and keywords", { timeout: 20_000 }, async () => {
	// The shell writes its process ID, which Git Bash's `bin/bash.exe` hides behind the bash it starts, then never ends.
	const dir = await mkdtemp(join(tmpdir(), "shellmode-stuck-"));
	const pidFile = join(dir, "pid").replaceAll("\\", "/");
	const prefix = `{ cat /proc/$$/winpid 2>/dev/null || echo $$; } > "${pidFile}"; while :; do :; done`;
	let pid = Number.NaN;
	try {
		const { has, failures } = await inventoryOf({ bash: bashCommands }, piWith({ shellCommandPrefix: prefix }), AbortSignal.timeout(1000));
		assert.deepEqual(["if", "node"].map(has), [true, false]);
		assert.match(failures[0] ?? "", /^bash: /);
		pid = Number(await readFile(pidFile, "utf8"));
		for (let tries = 0; alive(pid) && tries < 50; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
		assert.equal(alive(pid), false);
	} finally {
		if (alive(pid)) process.kill(pid, "SIGKILL");
		await rm(dir, { recursive: true, force: true, maxRetries: 5 });
	}
});

function alive(pid: number): boolean {
	try {
		return Number.isInteger(pid) && process.kill(pid, 0);
	} catch {
		return false;
	}
}

test("a listing that never settles ends when the signal aborts", { timeout: 20_000 }, async () => {
	const { has, failures } = await inventoryOf({ stuck: { fixed: ["stuck-builtin"], list: () => new Promise(() => {}) } }, piWith(), AbortSignal.timeout(200));
	assert.equal(has("stuck-builtin"), true);
	assert.equal(failures.length, 1);
});

test("a shell that exits before it reads its stdin fails, and leaves Pi's process running", async () => {
	const exits = { file: process.execPath, args: ["-e", "process.exit(3)"], input: "x".repeat(16 * 1024 * 1024) };
	await assert.rejects(linesOf(exits, AbortSignal.timeout(10_000)));
});

test("a shell that cannot start fails, and leaves its signal as it found it", async () => {
	const controller = new AbortController();
	await assert.rejects(linesOf({ file: join(tmpdir(), "no-such-shell"), args: [] }, controller.signal), { code: "ENOENT" });
	assert.equal(getEventListeners(controller.signal, "abort").length, 0);
	const starts = mock.method(childProcess, "execFile");
	syncBuiltinESMExports();
	try {
		controller.abort();
		assert.equal(starts.mock.callCount(), 0);
	} finally {
		mock.restoreAll();
		syncBuiltinESMExports();
	}
});

test("PowerShell has either edition's aliases, functions and keywords, and the programs on PATH, and starts no process", { skip: process.platform !== "win32" && "PowerShell runs on Windows here" }, async () => {
	const starts = (["spawn", "spawnSync", "execFile", "execFileSync"] as const).map((method) => mock.method(childProcess, method));
	syncBuiltinESMExports();
	try {
		const { has, failures } = await inventoryOf({ powershell: powershellCommands });
		assert.deepEqual(failures, []);
		assert.deepEqual(["if", "gci", "ls", "curl", "node", "NODE", "else", "no-such-command-here"].map(has), [true, true, true, true, true, true, false, false]);
		assert.equal(starts.reduce((sum, start) => sum + start.mock.callCount(), 0), 0);
	} finally {
		mock.restoreAll();
		syncBuiltinESMExports();
	}
});
