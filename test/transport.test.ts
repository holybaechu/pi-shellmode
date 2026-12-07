// Which names each shell already has as commands, asked of the real shells.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { bashCommands, commandsAmong, commandsAmongNow, powershellCommands, type ShellCommands } from "../src/transport.ts";

/** Enough of Pi for the shells' settings: `shellPath` picks the shell bash commands run in. */
function piWith(shellPath?: string): ExtensionAPI {
	return { getSettings: () => ({ shellPath }) } as unknown as ExtensionAPI;
}

const DASH = ["/bin/dash", "/usr/bin/dash"].find((path) => existsSync(path));

for (const [way, commandsAmongNames] of [
	["asked while the process runs on", commandsAmong],
	["asked while the process waits", commandsAmongNow],
] as const) {
	/** The names among `names` that `shell` already has as commands. */
	const commandsOf = async (shell: ShellCommands, pi: ExtensionAPI, names: readonly string[]) => commandsAmongNames(names, () => shell(pi, names));

	test(`${way}: bash finds its builtins and the programs on PATH`, async () => {
		assert.deepEqual(await commandsOf(bashCommands, piWith(), ["test", "node", "no-such-command-here"]), ["test", "node"]);
	});

	test(`${way}: a POSIX sh such as dash finds them too`, { skip: !DASH && "no dash here" }, async () => {
		assert.deepEqual(await commandsOf(bashCommands, piWith(DASH), ["test", "node", "no-such-command-here"]), ["test", "node"]);
	});

	test(`${way}: a shell Pi cannot find has no commands`, async () => {
		assert.deepEqual(await commandsOf(bashCommands, piWith(join(tmpdir(), "no-such-shell")), ["test"]), []);
	});

	test(`${way}: a shell that fails to answer cannot tell`, async () => {
		// Node takes `-c` for its syntax check, and the query for a script file it cannot find.
		assert.equal(await commandsOf(bashCommands, piWith(process.execPath), ["test"]), undefined);
	});

	test(`${way}: bash finds the programs in Pi's bin dir, whatever else spells PATH`, { skip: process.platform === "win32" && "Windows has one Path" }, async () => {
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
			assert.deepEqual(await commandsOf(bashCommands, piWith(), ["pi-only-program"]), ["pi-only-program"]);
		} finally {
			for (const key of Object.keys(process.env)) delete process.env[key];
			Object.assign(process.env, env);
			await rm(agentDir, { recursive: true, force: true });
		}
	});

	test(`${way}: PowerShell has its keywords, and numbers, which it would not run as commands`, { skip: process.platform !== "win32" && "PowerShell runs on Windows here" }, async () => {
		assert.deepEqual(await commandsOf(powershellCommands, piWith(), ["if", "123", "0x10", "1gb", "Get-Item", "no-such-command-here"]), ["if", "123", "0x10", "1gb", "Get-Item"]);
	});
}
